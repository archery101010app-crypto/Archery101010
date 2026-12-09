import SwiftUI
import Foundation
import WatchConnectivity
import CoreMotion
import HealthKit
import WatchKit
#if canImport(AppIntents)
import AppIntents
#endif

/// ARCHERY 101010 — Official WatchOS Companion App (`watchOS 9+`)
/// Matte OLED Design DNA:
///  - Official 4K Retina Brand Logo (`brand_logo_full`) at 100% full luminance
///  - Tabular Athletic Numerals (`Outfit` / Rounded Tabular)
///  - Bilingual ES/EN + Metric/Imperial Regional Units
///  - 5 Screens synchronized in real time via `WatchConnectivity` + Spark-Safe 256-Bit Cloud Token:
///      0: 4-Digit Counter (`0 0 0 0`) + Analysis Mode + Walked Distance & `kcal`
///      1: Scrollable XL 4x3 Scorepad (`X, 10..1, M`) + All End Slots + `BORRAR`/`DEL` & `SIG. TANDA`/`NEXT END`
///      2: Biometrics (`PULSO`, `DISTANCIA`/`DISTANCE`, `PASOS`/`STEPS`, `kcal`)
///      3: Session Summary + 2-Tap Confirmed `GUARDAR`/`SAVE`
///      4: 6-Digit Cloud Handshake (`watch_pairings` -> `watch_sessions` + Digital Crown)
@main
struct Archery101010WatchApp: App {
    @StateObject private var viewModel = WatchSessionViewModel.shared

    var body: some Scene {
        WindowGroup {
            ArcheryWatchPagerView(vm: viewModel)
                .background(Color(red: 2/255, green: 3/255, blue: 5/255))
        }
    }
}

#if canImport(AppIntents)
@available(watchOS 10.0, *)
struct ArcheryHardwareActionIntent: AppIntent {
    static var title: LocalizedStringResource = "Registrar Acción de Tiro"
    static var description = IntentDescription("Inicia o detiene el análisis biomecánico o suma una flecha en ARCHERY 101010.")
    static var openAppWhenRun: Bool = true

    @MainActor
    func perform() async throws -> some IntentResult {
        WatchSessionViewModel.shared.handleHardwarePrimaryAction()
        return .result()
    }
}
#endif

private struct QueuedCloudWatchCommand: Codable {
    let cmdId: String
    let cmdSeq: Int64
    let createdAtMs: Int64
    let eventType: String
    let extraValue: String?
    let delta: Int?
    let totalScore: Int
    let stepsCount: Int
    let distanceWalkedM: Int
    let activeKcal: Int
    let heartRateBpm: Int
    let avgHeartRateBpm: Int
    let maxHeartRateBpm: Int
    let enabled: Bool?
    let sensitivityLevel: Int?
    let calibrateZeroAt: Int64?
    let zeroGravityVec: [Double]?
}

final class WatchSessionViewModel: NSObject, ObservableObject, WCSessionDelegate, HKWorkoutSessionDelegate, HKLiveWorkoutBuilderDelegate {
    static let shared = WatchSessionViewModel()

    @Published var screenIndex: Int = 0 {
        didSet {
            if screenIndex != oldValue {
                markUserActivity(isWriteAction: false)
                if (screenIndex == 2 || screenIndex == 3) && heartRateBpm == 0 {
                    startHeartRateStreamingIfSupported()
                }
            }
        }
    }
    @Published var arrowCount: Int = 0
    @Published var totalScore: Int = 0
    @Published var currentEnd: Int = 1
    @Published var endsCount: Int = 12
    @Published var arrowsPerEnd: Int = 6
    @Published var currentEndArrows: [String] = []
    @Published var distanceM: Int = 18
    @Published var bowPoundageLbs: Double = 38.0
    @Published var athleteWeightKg: Double = 72.0
    @Published var practiceTypeStr: String = "Práctica"
    @Published var stepsCount: Int = 0
    @Published var distanceWalkedM: Double = 0.0
    @Published var syncedActiveKcal: Int = -1
    @Published var heartRateBpm: Int = 0
    @Published var avgHeartRateBpm: Int = 0
    @Published var maxHeartRateBpm: Int = 0
    @Published var hrSensorStatus: String = "idle"
    @Published var autoDetectEnabled: Bool = false
    @Published var analysisMode: Bool = false
    @Published var manualAnalysisRecording: Bool = false {
        didSet {
            imuLock.lock()
            isManualRecordingOnImuQueue = manualAnalysisRecording
            imuLock.unlock()
        }
    }
    @Published var manualAnalysisElapsedSec: Double = 0.0
    @Published var lastAnalysisStabPct: Int = 0
    @Published var sensitivityLevel: Int = 1 // 0: BAJA/LOW, 1: MEDIA/MED, 2: ALTA/HIGH
    @Published var isWalkingPaused: Bool = false
    @Published var isPhoneConnected: Bool = false
    @Published var scorepadHintText: String = ""

    // Finish Session 2-tap confirmation & unlinked protection
    @Published var showFinishConfirmation: Bool = false
    @Published var showUnlinkedSaveWarning: Bool = false

    // 3-Digit -> 256-Bit Cloud Sync state (Smart-TV Reverse Link + Legacy Fallback)
    @Published var pairingDigits: [Int] = [1, 0, 0]
    @Published var hasPairingCode: Bool = false
    @Published var pairingCode: String = ""
    @Published var cloudSessionToken: String = ""
    @Published var isEditingCode: Bool = false
    @Published var editDigitPos: Int = 0
    @Published var isCloudSynced: Bool = false
    @Published var isClaimingPairing: Bool = false
    @Published var linkRequestPublished: Bool = false
    @Published var cloudStatusMessage: String = ""
    @Published var pendingQueueCount: Int = 0

    var bowTypeStr: String = "Barebow"
    var bowWristStr: String = "LEFT"
    private var syncedSettleScale: Double = 1.0
    private var calibratedZeroVec: [Double]? = nil

    private var manualAnalysisStartMs: Int64 = 0
    private var manualStartPhoneTs: Int64 = 0
    private var manualStartFromWatch: Bool = false
    private var manualTimer: Timer?
    private var lastHandledStartAt: Int64 = 0
    private var lastHandledStopAt: Int64 = 0
    private var lastConsumedPhoneStartTs: Int64 = 0
    private var hasSeededManualBaseline: Bool = false
    private var lastAnalysisReleaseMs: Int64 = 0
    private var lastHandledCalibrateAt: Int64 = 0

    var isSpanish: Bool {
        if #available(watchOS 9.0, iOS 16.0, *) {
            return Locale.current.language.languageCode?.identifier == "es"
        } else {
            return (Locale.current.languageCode ?? "en").lowercased().hasPrefix("es")
        }
    }

    var isImperial: Bool {
        return !Locale.current.usesMetricSystem
    }

    var isScoredPractice: Bool {
        let lower = practiceTypeStr.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if lower == "volumen" || lower == "volume" {
            return totalScore > 0 || !currentEndArrows.isEmpty
        }
        return true
    }

    func tr(_ es: String, _ en: String) -> String {
        return isSpanish ? es : en
    }

    // Persistent UserDefaults keys
    private let deviceIdPrefsKey = "archery_watchos_device_id"
    private let pairingCodePrefsKey = "pairingCode"
    private let sessionTokenPrefsKey = "cloudSessionToken"
    private let cmdSeqPrefsKey = "archery_watchos_cmd_seq"
    private let fifoQueuePrefsKey = "archery_watchos_pending_cloud_fifo_v2"
    private let weightKgPrefsKey = "archery_watchos_athlete_weight_kg"
    private let practiceTypePrefsKey = "archery_watchos_practice_type"
    private let maxCloudQueueSize = 100

    private(set) var watchDeviceId: String = ""
    private var pendingCloudCmdQueue: [QueuedCloudWatchCommand] = []
    private var isSendingCloudCmd: Bool = false
    private var isPollingCloud: Bool = false
    private var pollInFlightStartedMs: Int64 = 0
    private var latestMutatingCloudCmdId: String = ""
    private var linkRequestPublishedAtMs: Int64 = 0
    private var userEditedPairingCode: Bool = false
    private var pairingTerminalError: Bool = false

    private lazy var cloudUrlSession: URLSession = {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
        cfg.urlCache = nil
        cfg.timeoutIntervalForRequest = 12.0
        cfg.timeoutIntervalForResource = 20.0
        return URLSession(configuration: cfg)
    }()

    private lazy var imuQueue: OperationQueue = {
        let q = OperationQueue()
        q.name = "com.archery101010.watch.imu100hz"
        q.maxConcurrentOperationCount = 1
        q.qualityOfService = .userInteractive
        return q
    }()
    private let imuLock = NSLock()

    private let motionManager = CMMotionManager()
    private let pedometer = CMPedometer()
    private let healthStore = HKHealthStore()
    private var workoutSession: HKWorkoutSession?
    private var workoutBuilder: HKLiveWorkoutBuilder?
    private var heartRateQuery: HKAnchoredObjectQuery?
    private var heartRateAnchor: HKQueryAnchor?
    private var seenHrSampleIds: [UUID] = []
    private var hrSampleWatchdogWorkItem: DispatchWorkItem?
    private var lastHrSampleReceivedMs: Int64 = 0
    private var hrSampleSum: Int = 0
    private var hrSampleCount: Int = 0
    private var lastHrPhoneSendMs: Int64 = 0
    private var lastHrCloudPushMs: Int64 = 0

    private var hasHardwarePedometer: Bool = false
    private var currentSessionId: String = ""
    private var lastShotTimeMs: Int64 = 0
    private var lastStepTimeMs: Int64 = 0
    private var prevStepTimeMs: Int64 = 0
    private var recentStepBoutCount: Int = 0
    private var walkingLockUntilMs: Int64 = 0
    private var smoothedMagG: Double = 1.0
    private var latestAccVec: [Double] = [0.0, 0.0, 1.0]
    private var crownAxisSign: Double = 1.0

    // 7-Gate 3D + 6-Axis Gyro Biomechanical Ring Buffer (100Hz processed on dedicated serial imuQueue)
    private struct MotionSample {
        let t: Int64
        let ax: Double
        let ay: Double
        let az: Double
        let gx: Double
        let gy: Double
        let gz: Double
        let magG: Double
        let linG: Double
        let gyroRad: Double
    }
    private var motionBuf: [MotionSample] = []
    private var latestGyroRad: Double = -1.0
    private var latestGyroX: Double = 0.0
    private var latestGyroY: Double = 0.0
    private var latestGyroZ: Double = 0.0
    private var lastGyroMs: Int64 = 0
    private var sensorEpochOffsetMs: Int64 = 0
    private var hasSensorEpochOffset: Bool = false
    private var lastAccelSampleMs: Int64 = 0
    private var prevSigG: Double = 0.0
    private var prevPrevSigG: Double = 0.0
    private var peakTimesMs: [Int64] = []

    // Post-release 220ms follow-through verification (100% IMU)
    private var isManualRecordingOnImuQueue: Bool = false
    private var pendingShotActive: Bool = false
    private var pendingShotStartMs: Int64 = 0
    private var pendingFollowN: Int = 0
    private var pendingFollowSumLinG: Double = 0.0
    private var pendingFollowSumAxG: Double = 0.0
    private var pendingFollowSumGyro: Double = 0.0
    private var pendingFollowGyroN: Int = 0

    private var accelCandidateStepT: [Int64] = []
    private var accelRhythmicCadenceActive: Bool = false
    private var lastSyncedStepsCount: Int = 0
    private var lastTelemetrySyncTimeMs: Int64 = 0
    private var cmdSequence: Int64 = 0
    private var cloudPollTimer: Timer?
    private var lastActivityMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    private var lastCloudPollMs: Int64 = 0
    private var lastLocalActionMs: Int64 = 0
    private var lastRemoteStateSig: String = ""
    private var lastPhoneContextSig: String = ""

    override init() {
        super.init()
        let bootNowMs = Int64(Date().timeIntervalSince1970 * 1000)
        lastActivityMs = bootNowMs
        let defaults = UserDefaults.standard

        // 1. Stable persisted watchDeviceId ("WATCHOS-<UUID>", <= 80 chars)
        if let savedDevId = defaults.string(forKey: deviceIdPrefsKey),
           !savedDevId.isEmpty,
           savedDevId.count <= 80 {
            watchDeviceId = savedDevId
        } else {
            let generated = "WATCHOS-" + UUID().uuidString
            watchDeviceId = String(generated.prefix(80))
            defaults.set(watchDeviceId, forKey: deviceIdPrefsKey)
        }

        // 2. Persisted sequence counter & FIFO command queue
        cmdSequence = Int64(max(0, defaults.integer(forKey: cmdSeqPrefsKey)))
        loadPersistedCloudCmdQueue()

        // 3. IMU auto-detect & athlete profile settings
        autoDetectEnabled = defaults.bool(forKey: "autoDetectEnabled_v2")
        if defaults.object(forKey: "sensitivityLevel") != nil {
            sensitivityLevel = max(0, min(2, defaults.integer(forKey: "sensitivityLevel")))
        }
        let savedWeight = defaults.double(forKey: weightKgPrefsKey)
        if savedWeight >= 25.0 && savedWeight <= 250.0 {
            athleteWeightKg = savedWeight
        }
        if let savedPt = defaults.string(forKey: practiceTypePrefsKey), !savedPt.isEmpty {
            practiceTypeStr = savedPt
        }

        currentSessionId = defaults.string(forKey: "currentSessionId") ?? ""

        // 4. Persisted 3-digit pairingCode & 256-bit cloudSessionToken
        if let savedCode = defaults.string(forKey: pairingCodePrefsKey), Self.isValidPairingCode(savedCode) {
            pairingCode = savedCode
            hasPairingCode = true
            parsePairingDigits(savedCode)
        }
        if let savedToken = defaults.string(forKey: sessionTokenPrefsKey), Self.isValidSessionToken(savedToken) {
            cloudSessionToken = savedToken
        } else if !hasPairingCode {
            generateFreshWatchLinkCode()
            defaults.set(pairingCode, forKey: pairingCodePrefsKey)
        }

        if WCSession.isSupported() {
            let session = WCSession.default
            session.delegate = self
            session.activate()
        }

        restartPedometerFromNow()
        syncShotDetectionMotionSensors()
        if !currentSessionId.isEmpty || arrowCount > 0 || analysisMode {
            startHeartRateStreamingIfSupported()
        }

        if hasPairingCode {
            if !cloudSessionToken.isEmpty {
                processPendingCloudCmdQueue()
                pollFirestoreCloud()
            } else {
                // Brief 1.2s WCSession grace window so iPhone companion pushes sessionToken before standalone cloud link publishes
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
                    guard let self = self else { return }
                    if self.cloudSessionToken.isEmpty {
                        self.claimPairingTokenIfNeeded()
                    }
                }
            }
        }
        startCloudPollingTimer()
    }

    deinit {
        cloudPollTimer?.invalidate()
        manualTimer?.invalidate()
        stopHeartRateStreaming()
    }

    // MARK: - Validation Helpers

    private static func isValidPairingCode(_ code: String) -> Bool {
        guard code.count == 3 else { return false }
        for b in code.utf8 {
            if b < 48 || b > 57 { return false }
        }
        return true
    }

    private static func isValidSessionToken(_ token: String) -> Bool {
        let count = token.utf8.count
        guard count >= 32 && count <= 64 else { return false }
        for b in token.utf8 {
            let isUpper = (b >= 65 && b <= 90)
            let isLower = (b >= 97 && b <= 122)
            let isDigit = (b >= 48 && b <= 57)
            let isSafeSym = (b == 45 || b == 95) // '-' or '_'
            if !(isUpper || isLower || isDigit || isSafeSym) {
                return false
            }
        }
        return true
    }

    private func nextCmdSequence() -> Int64 {
        cmdSequence += 1
        if cmdSequence >= 999_999_000 {
            cmdSequence = 1
        }
        UserDefaults.standard.set(Int(truncatingIfNeeded: cmdSequence), forKey: cmdSeqPrefsKey)
        return cmdSequence
    }

    // MARK: - Session Lifecycle & Pedometer

    private func resetSessionCounters(newSessionId: String) {
        currentSessionId = newSessionId
        UserDefaults.standard.set(newSessionId, forKey: "currentSessionId")
        arrowCount = 0
        totalScore = 0
        currentEnd = 1
        currentEndArrows.removeAll()
        stepsCount = 0
        lastSyncedStepsCount = 0
        distanceWalkedM = 0.0
        syncedActiveKcal = 0
        avgHeartRateBpm = 0
        maxHeartRateBpm = 0
        hrSampleSum = 0
        hrSampleCount = 0
        seenHrSampleIds.removeAll()
        heartRateAnchor = nil
        lastAnalysisStabPct = 0
        lastAnalysisReleaseMs = 0
        manualAnalysisRecording = false
        manualStartFromWatch = false
        manualAnalysisStartMs = 0
        manualStartPhoneTs = 0
        manualTimer?.invalidate()
        manualTimer = nil
        scorepadHintText = ""
        imuLock.lock()
        accelCandidateStepT.removeAll()
        accelRhythmicCadenceActive = false
        imuLock.unlock()
        restartPedometerFromNow()
    }

    private func restartPedometerFromNow() {
        guard CMPedometer.isStepCountingAvailable() else { return }
        hasHardwarePedometer = true
        pedometer.stopUpdates()
        pedometer.startUpdates(from: Date()) { [weak self] data, _ in
            guard let self = self, let data = data else { return }
            DispatchQueue.main.async {
                let newSteps = max(0, data.numberOfSteps.intValue)
                if newSteps > self.stepsCount {
                    let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
                    self.recordDetectedStep(nowMs: nowMs)
                }
                self.stepsCount = newSteps
                let pedDist = data.distance?.doubleValue ?? (Double(self.stepsCount) * 0.78)
                self.distanceWalkedM = max(self.distanceWalkedM, pedDist, Double(self.stepsCount) * 0.78)
                self.maybeSyncTelemetryToPhone()
            }
        }
    }

    // MARK: - Biomechanical 100Hz IMU Pipeline (Dedicated Serial Background Queue)

    private func isTrueArcheryAnchorOnImuQueue(
        nowMs: Int64,
        windowMs: Int64,
        quietMeanG: Double,
        quietPeakG: Double,
        preRampG: Double,
        axisSpanG: Double,
        gyroMeanMax: Double,
        gyroPeakMax: Double
    ) -> Bool {
        let end = nowMs - 45
        let start = end - windowMs
        let recentStart = end - 220
        var n = 0
        var recentN = 0
        var gyroN = 0
        var oldest: Int64 = Int64.max
        var sumLin = 0.0
        var recentSumLin = 0.0
        var sumAx = 0.0, sumAy = 0.0, sumAz = 0.0
        var minAx = Double.greatestFiniteMagnitude, maxAx = -Double.greatestFiniteMagnitude
        var minAy = Double.greatestFiniteMagnitude, maxAy = -Double.greatestFiniteMagnitude
        var minAz = Double.greatestFiniteMagnitude, maxAz = -Double.greatestFiniteMagnitude
        var sumGyro = 0.0

        imuLock.lock()
        let snapshot = motionBuf
        imuLock.unlock()

        for s in snapshot.reversed() {
            if s.t < start { break }
            if s.t > end { continue }
            if s.linG > quietPeakG { return false }
            if s.gyroRad >= 0 && s.gyroRad > gyroPeakMax { return false }
            sumLin += s.linG
            if s.t >= recentStart {
                recentSumLin += s.linG
                recentN += 1
            }
            sumAx += s.ax; sumAy += s.ay; sumAz += s.az
            if s.ax < minAx { minAx = s.ax }; if s.ax > maxAx { maxAx = s.ax }
            if s.ay < minAy { minAy = s.ay }; if s.ay > maxAy { maxAy = s.ay }
            if s.az < minAz { minAz = s.az }; if s.az > maxAz { maxAz = s.az }
            if s.gyroRad >= 0 {
                sumGyro += s.gyroRad
                gyroN += 1
            }
            n += 1
            oldest = s.t
        }

        guard n >= 16, oldest != Int64.max, Double(end - oldest) >= Double(windowMs) * 0.85 else { return false }
        guard (sumLin / Double(n)) <= quietMeanG else { return false }
        if recentN >= 3 && (recentSumLin / Double(recentN)) > preRampG { return false }

        let meanAx = sumAx / Double(n)
        let meanAy = sumAy / Double(n)
        let meanAz = sumAz / Double(n)
        let gNorm = sqrt(meanAx * meanAx + meanAy * meanAy + meanAz * meanAz)
        guard gNorm >= 0.84 && gNorm <= 1.16 else { return false }
        let forearmVert = abs(meanAx) / gNorm
        let perpG = sqrt(meanAy * meanAy + meanAz * meanAz)
        guard forearmVert <= 0.68 && perpG >= 0.69 else { return false }
        guard (maxAx - minAx) <= axisSpanG && (maxAy - minAy) <= axisSpanG && (maxAz - minAz) <= axisSpanG else { return false }
        if gyroN >= 8 && (sumGyro / Double(gyroN)) > gyroMeanMax { return false }
        return true
    }

    private func recordDetectedStep(nowMs: Int64, stepDelta: Int = 1) {
        if (nowMs - lastStepTimeMs) > 9000 {
            recentStepBoutCount = 0
        }
        recentStepBoutCount += max(1, stepDelta)
        prevStepTimeMs = lastStepTimeMs
        lastStepTimeMs = nowMs
        pendingShotActive = false
        let lockDuration: Int64 = (recentStepBoutCount >= 4) ? 9000 : 4800
        walkingLockUntilMs = max(walkingLockUntilMs, nowMs + lockDuration)
        if !isWalkingPaused {
            isWalkingPaused = true
        }
    }

    private func evaluateFallbackRhythmicStepOnImuQueue(nowMs: Int64) -> Int {
        if let last = accelCandidateStepT.last, (nowMs - last) > 2200 {
            accelCandidateStepT.removeAll()
            accelRhythmicCadenceActive = false
        }
        accelCandidateStepT.append(nowMs)
        if accelCandidateStepT.count > 4 {
            accelCandidateStepT.removeFirst()
        }
        guard accelCandidateStepT.count >= 4 else { return 0 }
        let g1 = Double(accelCandidateStepT[1] - accelCandidateStepT[0])
        let g2 = Double(accelCandidateStepT[2] - accelCandidateStepT[1])
        let g3 = Double(accelCandidateStepT[3] - accelCandidateStepT[2])
        if g1 >= 320 && g1 <= 1350 && g2 >= 320 && g2 <= 1350 && g3 >= 320 && g3 <= 1350 {
            let avg = (g1 + g2 + g3) / 3.0
            let tol = avg * 0.28
            if abs(g1 - avg) <= tol && abs(g2 - avg) <= tol && abs(g3 - avg) <= tol {
                if !accelRhythmicCadenceActive {
                    accelRhythmicCadenceActive = true
                    return 4
                }
                return 1
            }
        }
        accelRhythmicCadenceActive = false
        return 0
    }

    func syncShotDetectionMotionSensors() {
        if analysisMode || autoDetectEnabled {
            startInertial100HzSensors()
            return
        }
        pendingShotActive = false
        if isWalkingPaused {
            isWalkingPaused = false
        }
        if motionManager.isDeviceMotionActive {
            motionManager.stopDeviceMotionUpdates()
        }
        if motionManager.isGyroActive {
            motionManager.stopGyroUpdates()
        }
        if motionManager.isAccelerometerActive {
            motionManager.stopAccelerometerUpdates()
        }
        imuLock.lock()
        motionBuf.removeAll()
        imuLock.unlock()
    }

    private func resolveSensorEpochMs(sensorBootSec: TimeInterval, wallNowMs: Int64) -> Int64 {
        guard sensorBootSec > 0 else { return wallNowMs }
        let sensorMs = Int64(sensorBootSec * 1000.0)
        if !hasSensorEpochOffset {
            sensorEpochOffsetMs = wallNowMs - sensorMs
            hasSensorEpochOffset = true
        } else {
            let est = sensorMs + sensorEpochOffsetMs
            let drift = wallNowMs - est
            if abs(drift) > 2500 {
                sensorEpochOffsetMs = wallNowMs - sensorMs
            } else if drift > 40 {
                sensorEpochOffsetMs += 1
            } else if drift < -40 {
                sensorEpochOffsetMs -= 1
            }
        }
        return sensorMs + sensorEpochOffsetMs
    }

    private static func normalizeZeroVecToMs2(_ raw: [Double]?) -> [Double]? {
        guard let raw = raw, raw.count == 3 else { return nil }
        let x = raw[0], y = raw[1], z = raw[2]
        guard x.isFinite && y.isFinite && z.isFinite else { return nil }
        let norm = sqrt(x * x + y * y + z * z)
        if norm >= 6.0 && norm <= 13.5 {
            if abs(x) < 0.05 && abs(y) < 0.05 && abs(z - 9.81) < 0.25 { return nil }
            return [x, y, z]
        }
        if norm >= 0.6 && norm <= 1.45 {
            let g = 9.80665
            let sx = x * g, sy = y * g, sz = z * g
            if abs(sx) < 0.05 && abs(sy) < 0.05 && abs(sz - 9.81) < 0.25 { return nil }
            return [sx, sy, sz]
        }
        if norm >= 600.0 && norm <= 1450.0 {
            let sc = 9.80665 / 1000.0
            return [x * sc, y * sc, z * sc]
        }
        return nil
    }

    private func refreshCrownAxisSignOnMain() {
        let applyCrownSign = { [weak self] in
            guard let self = self else { return }
            let sign: Double = (WKInterfaceDevice.current().crownOrientation == .left) ? -1.0 : 1.0
            self.imuLock.lock()
            self.crownAxisSign = sign
            self.imuLock.unlock()
        }
        if Thread.isMainThread {
            applyCrownSign()
        } else {
            DispatchQueue.main.async(execute: applyCrownSign)
        }
    }

    private func startInertial100HzSensors() {
        guard autoDetectEnabled || analysisMode else { return }
        refreshCrownAxisSignOnMain()

        // Primary watchOS 6-axis path: CMDeviceMotion (watchOS does not deliver raw startGyroUpdates; CMDeviceMotion supplies fused gravity + userAcceleration + rotationRate)
        if motionManager.isDeviceMotionAvailable {
            if motionManager.isAccelerometerActive {
                motionManager.stopAccelerometerUpdates()
            }
            if !motionManager.isDeviceMotionActive {
                motionManager.deviceMotionUpdateInterval = 0.01 // 100 Hz
                motionManager.startDeviceMotionUpdates(to: imuQueue) { [weak self] data, _ in
                    guard let self = self, let data = data else { return }
                    self.imuLock.lock()
                    let cSign = self.crownAxisSign
                    self.imuLock.unlock()
                    // Negate CoreMotion (-1g face-up) to canonical upward proper-acceleration (+1g face-up, matching Wear OS / SI +9.81 m/s²)
                    // and apply R_z(pi) when Digital Crown is on the LEFT so physical watch screen axes never invert 180 deg.
                    let axG = -cSign * (data.gravity.x + data.userAcceleration.x)
                    let ayG = -cSign * (data.gravity.y + data.userAcceleration.y)
                    let azG = -(data.gravity.z + data.userAcceleration.z)
                    let rot = data.rotationRate
                    let gx = cSign * rot.x
                    let gy = cSign * rot.y
                    let gz = rot.z
                    self.processCanonicalImuSampleOnQueue(
                        sensorBootSec: data.timestamp,
                        axG: axG,
                        ayG: ayG,
                        azG: azG,
                        gx: gx,
                        gy: gy,
                        gz: gz,
                        hasGyro: true
                    )
                }
            }
            return
        }

        // Hardware fallback ONLY when CMDeviceMotion is unavailable
        if motionManager.isAccelerometerAvailable && !motionManager.isAccelerometerActive {
            motionManager.accelerometerUpdateInterval = 0.01 // 100 Hz
            motionManager.startAccelerometerUpdates(to: imuQueue) { [weak self] data, _ in
                guard let self = self, let data = data else { return }
                self.imuLock.lock()
                let cSign = self.crownAxisSign
                self.imuLock.unlock()
                let acc = data.acceleration
                self.processCanonicalImuSampleOnQueue(
                    sensorBootSec: data.timestamp,
                    axG: -cSign * acc.x,
                    ayG: -cSign * acc.y,
                    azG: -acc.z,
                    gx: 0.0,
                    gy: 0.0,
                    gz: 0.0,
                    hasGyro: false
                )
            }
        }
    }

    private func processCanonicalImuSampleOnQueue(
        sensorBootSec: TimeInterval,
        axG: Double,
        ayG: Double,
        azG: Double,
        gx: Double,
        gy: Double,
        gz: Double,
        hasGyro: Bool
    ) {
        let magG = sqrt(axG * axG + ayG * ayG + azG * azG)
        let dynamicG = magG - smoothedMagG
        smoothedMagG = (0.95 * smoothedMagG) + (0.05 * magG)
        let linearG = abs(magG - 1.0)
        let activeGyro = hasGyro ? sqrt(gx * gx + gy * gy + gz * gz) : -1.0
        let wallMs = Int64(Date().timeIntervalSince1970 * 1000)

        imuLock.lock()
        var nowMs = resolveSensorEpochMs(sensorBootSec: sensorBootSec, wallNowMs: wallMs)
        if nowMs <= lastAccelSampleMs {
            nowMs = lastAccelSampleMs + 1
        }
        lastAccelSampleMs = nowMs
        latestAccVec = [axG, ayG, azG]
        if hasGyro {
            latestGyroX = gx
            latestGyroY = gy
            latestGyroZ = gz
            latestGyroRad = activeGyro
            lastGyroMs = nowMs
        }
        let manualRecActive = isManualRecordingOnImuQueue
        imuLock.unlock()

        let autoOn = autoDetectEnabled && !manualRecActive
        let sens = sensitivityLevel

        // Gait / bow-carry cadence lock
        let sigG = max(linearG, abs(dynamicG))
        var nextWalkingPausedChange: Bool? = nil
        if prevSigG >= 0.11 && prevSigG > prevPrevSigG && prevSigG >= sigG
            && (peakTimesMs.last == nil || (nowMs - peakTimesMs.last!) >= 290) {
            peakTimesMs.append(nowMs)
            while let first = peakTimesMs.first, (nowMs - first) > 4500 {
                peakTimesMs.removeFirst()
            }
            if peakTimesMs.count >= 3 {
                let c = peakTimesMs.count
                let g1 = Double(peakTimesMs[c - 1] - peakTimesMs[c - 2])
                let g2 = Double(peakTimesMs[c - 2] - peakTimesMs[c - 3])
                if g1 >= 290 && g1 <= 1450 && g2 >= 290 && g2 <= 1450 {
                    let avg2 = (g1 + g2) / 2.0
                    if abs(g1 - avg2) <= avg2 * 0.34 && abs(g2 - avg2) <= avg2 * 0.34 {
                        walkingLockUntilMs = max(walkingLockUntilMs, nowMs + 6500)
                        pendingShotActive = false
                        nextWalkingPausedChange = true
                    }
                }
            }
        }
        prevPrevSigG = prevSigG
        prevSigG = sigG

        if nowMs >= walkingLockUntilMs && nextWalkingPausedChange == nil && isWalkingPaused {
            nextWalkingPausedChange = false
        }
        if let wp = nextWalkingPausedChange {
            DispatchQueue.main.async { [weak self] in
                if self?.isWalkingPaused != wp {
                    self?.isWalkingPaused = wp
                }
            }
        }

        // Fallback rhythmic step counter ONLY when hardware pedometer is unavailable
        if !hasHardwarePedometer
            && dynamicG >= 0.14
            && dynamicG <= 1.15
            && (nowMs - lastStepTimeMs) > 380
            && (nowMs - lastShotTimeMs) > 1500 {
            let addedSteps = evaluateFallbackRhythmicStepOnImuQueue(nowMs: nowMs)
            if addedSteps > 0 {
                DispatchQueue.main.async { [weak self] in
                    guard let self = self else { return }
                    self.recordDetectedStep(nowMs: nowMs, stepDelta: addedSteps)
                    self.stepsCount += addedSteps
                    self.distanceWalkedM = max(self.distanceWalkedM, Double(self.stepsCount) * 0.76)
                    self.maybeSyncTelemetryToPhone()
                }
            }
        }

        let thresholdG = (sens == 0) ? 2.35 : ((sens == 2) ? 1.55 : 1.92)
        let minJerkG = (sens == 0) ? 1.38 : ((sens == 2) ? 0.94 : 1.14)
        let quietMeanG = (sens == 0) ? 0.053 : ((sens == 2) ? 0.082 : 0.066)
        let quietPeakG = (sens == 0) ? 0.112 : ((sens == 2) ? 0.158 : 0.132)
        let preRampG = (sens == 0) ? 0.051 : ((sens == 2) ? 0.078 : 0.063)
        let axisSpanG = (sens == 0) ? 0.158 : ((sens == 2) ? 0.224 : 0.188)
        let gyroMeanMax = (sens == 0) ? 0.25 : ((sens == 2) ? 0.40 : 0.32)
        let gyroPeakMax = (sens == 0) ? 0.65 : ((sens == 2) ? 0.95 : 0.78)
        let stillWindowMs: Int64 = (sens == 0) ? 1550 : ((sens == 2) ? 1050 : 1300)
        let cooldownMs: Int64 = (sens == 0) ? 7000 : ((sens == 2) ? 5000 : 6000)
        let isWalkingBlocked = (nowMs < walkingLockUntilMs) || ((nowMs - lastStepTimeMs) < 4800)

        if pendingShotActive {
            if !autoOn || isWalkingBlocked {
                pendingShotActive = false
            } else {
                let elapsed = nowMs - pendingShotStartMs
                if elapsed >= 95 && elapsed <= 235 {
                    pendingFollowN += 1
                    pendingFollowSumLinG += linearG
                    pendingFollowSumAxG += axG
                    if activeGyro >= 0 {
                        pendingFollowSumGyro += activeGyro
                        pendingFollowGyroN += 1
                    }
                }
                if elapsed >= 220 {
                    pendingShotActive = false
                    var validFollow = pendingFollowN >= 2
                    if validFollow {
                        let meanFollowLin = pendingFollowSumLinG / Double(pendingFollowN)
                        let meanFollowAx = abs(pendingFollowSumAxG / Double(pendingFollowN))
                        let meanFollowGyro = pendingFollowGyroN >= 2
                            ? (pendingFollowSumGyro / Double(pendingFollowGyroN))
                            : 0.0
                        if meanFollowLin > 0.80 || meanFollowAx > 0.82 || meanFollowGyro > 4.2 {
                            validFollow = false
                        }
                    }
                    // 100% IMU Biomechanical Shot Gate (Zero Microphone Recording)
                    if validFollow && (nowMs - lastShotTimeMs) > cooldownMs {
                        let trigMs = pendingShotStartMs
                        lastShotTimeMs = nowMs
                        DispatchQueue.main.async { [weak self] in
                            guard let self = self else { return }
                            if self.analysisMode && !self.manualAnalysisRecording {
                                WKInterfaceDevice.current().play(.stop)
                                self.finalizeAnalysisWindow(
                                    startMs: trigMs - 9_500,
                                    endMs: trigMs,
                                    notifyPhoneStopFallback: false,
                                    isAutoShot: true
                                )
                            } else if !self.analysisMode {
                                self.incrementArrow(delta: 1, source: "watch_auto")
                            }
                        }
                    }
                }
            }
        } else if autoOn
            && !isWalkingBlocked
            && linearG >= thresholdG
            && (nowMs - lastShotTimeMs) > cooldownMs {
            var maxJump = 0.0
            imuLock.lock()
            let cnt = motionBuf.count
            if cnt > 0 {
                for k in 1...3 where cnt - k >= 0 {
                    maxJump = max(maxJump, abs(magG - motionBuf[cnt - k].magG))
                }
            }
            imuLock.unlock()

            if maxJump >= minJerkG && isTrueArcheryAnchorOnImuQueue(
                nowMs: nowMs,
                windowMs: stillWindowMs,
                quietMeanG: quietMeanG,
                quietPeakG: quietPeakG,
                preRampG: preRampG,
                axisSpanG: axisSpanG,
                gyroMeanMax: gyroMeanMax,
                gyroPeakMax: gyroPeakMax
            ) {
                pendingShotActive = true
                pendingShotStartMs = nowMs
                pendingFollowN = 0
                pendingFollowSumLinG = 0.0
                pendingFollowSumAxG = 0.0
                pendingFollowSumGyro = 0.0
                pendingFollowGyroN = 0
            }
        }

        let sample = MotionSample(
            t: nowMs,
            ax: axG,
            ay: ayG,
            az: azG,
            gx: gx,
            gy: gy,
            gz: gz,
            magG: magG,
            linG: linearG,
            gyroRad: activeGyro
        )
        imuLock.lock()
        if let lastS = motionBuf.last, (nowMs - lastS.t) < 8 && linearG < 0.056 {
            // Decimate >125 Hz sub-intervals while preserving linear shock peaks (> 0.55 m/s²)
            imuLock.unlock()
            return
        }
        motionBuf.append(sample)
        if motionBuf.count > 3600 {
            motionBuf.removeFirst(motionBuf.count - 3600)
        }
        imuLock.unlock()
    }

    private func calibrateZeroReference(notifyPhone: Bool) {
        refreshCrownAxisSignOnMain()
        if !motionManager.isDeviceMotionActive && !motionManager.isAccelerometerActive {
            startInertial100HzSensors()
        }
        imuLock.lock()
        let recent = Array(motionBuf.suffix(40))
        let fallbackVec = latestAccVec
        imuLock.unlock()

        let gToMs2 = 9.80665
        var meanX = fallbackVec[0] * gToMs2
        var meanY = fallbackVec[1] * gToMs2
        var meanZ = fallbackVec[2] * gToMs2
        if recent.count >= 4 {
            meanX = (recent.reduce(0.0) { $0 + $1.ax } / Double(recent.count)) * gToMs2
            meanY = (recent.reduce(0.0) { $0 + $1.ay } / Double(recent.count)) * gToMs2
            meanZ = (recent.reduce(0.0) { $0 + $1.az } / Double(recent.count)) * gToMs2
        }
        let roundedVecMs2 = [
            (meanX * 1000.0).rounded() / 1000.0,
            (meanY * 1000.0).rounded() / 1000.0,
            (meanZ * 1000.0).rounded() / 1000.0
        ]
        calibratedZeroVec = roundedVecMs2
        WKInterfaceDevice.current().play(.click)
        if notifyPhone {
            sendCommandToPhone([
                "type": "ANALYSIS_ZERO_VECTOR",
                "zeroGravityVec": roundedVecMs2
            ])
        }
    }

    // MARK: - HealthKit Workout Session, Builder & Deduplicated Anchored HR Query (AUD-WATCH-05)

    func startHeartRateStreamingIfSupported() {
        guard HKHealthStore.isHealthDataAvailable(),
              let hrType = HKObjectType.quantityType(forIdentifier: .heartRate) else {
            hrSensorStatus = "unavailable"
            sendHeartRateStatusToPhone(bpm: 0, status: "no_sensor")
            return
        }

        // If already running with an active query, do not recreate query from nil anchor!
        if let ws = workoutSession, ws.state == .running, heartRateQuery != nil {
            if heartRateBpm >= 30 {
                sendHeartRateStatusToPhone(bpm: heartRateBpm, status: "ok")
            }
            return
        }

        let shareTypes: Set<HKSampleType> = [HKObjectType.workoutType()]
        let readTypes: Set<HKObjectType> = [hrType]
        healthStore.requestAuthorization(toShare: shareTypes, read: readTypes) { [weak self] granted, _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                let workoutAuth = self.healthStore.authorizationStatus(for: HKObjectType.workoutType())
                guard granted && workoutAuth != .sharingDenied else {
                    self.hrSensorStatus = "permission_denied"
                    self.sendHeartRateStatusToPhone(bpm: 0, status: "permission_denied")
                    return
                }
                self.beginWorkoutAndHeartRateQuery(hrType: hrType)
            }
        }
    }

    private func beginWorkoutAndHeartRateQuery(hrType: HKQuantityType) {
        let startDate = Date()
        if workoutSession == nil || workoutSession?.state == .ended {
            let config = HKWorkoutConfiguration()
            config.activityType = .archery
            config.locationType = .outdoor
            if let session = try? HKWorkoutSession(healthStore: healthStore, configuration: config) {
                let builder = session.associatedWorkoutBuilder()
                builder.dataSource = HKLiveWorkoutDataSource(healthStore: healthStore, workoutConfiguration: config)
                session.delegate = self
                builder.delegate = self
                workoutSession = session
                workoutBuilder = builder
                session.prepare()
                session.startActivity(with: startDate)
                builder.beginCollection(withStart: startDate) { _, _ in }
            }
        }

        if heartRateQuery == nil {
            let predicate: NSPredicate? = (heartRateAnchor == nil)
                ? HKQuery.predicateForSamples(withStart: startDate.addingTimeInterval(-15), end: nil, options: .strictStartDate)
                : nil
            let query = HKAnchoredObjectQuery(
                type: hrType,
                predicate: predicate,
                anchor: heartRateAnchor,
                limit: HKObjectQueryNoLimit
            ) { [weak self] _, samples, _, newAnchor, _ in
                self?.handleHeartRateSamples(samples, newAnchor: newAnchor)
            }
            query.updateHandler = { [weak self] _, samples, _, newAnchor, _ in
                self?.handleHeartRateSamples(samples, newAnchor: newAnchor)
            }
            heartRateQuery = query
            hrSensorStatus = "connecting"
            healthStore.execute(query)
            armHeartRateSampleWatchdog()
        }
    }

    private func armHeartRateSampleWatchdog() {
        hrSampleWatchdogWorkItem?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            if self.lastHrSampleReceivedMs == 0 && self.heartRateQuery != nil {
                // HealthKit masks read-permission denial as 0 samples; surface clear status
                self.hrSensorStatus = "no_samples"
                self.sendHeartRateStatusToPhone(bpm: 0, status: "permission_denied")
            }
        }
        hrSampleWatchdogWorkItem = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 15.0, execute: work)
    }

    func stopHeartRateStreaming() {
        hrSampleWatchdogWorkItem?.cancel()
        hrSampleWatchdogWorkItem = nil

        if let q = heartRateQuery {
            healthStore.stop(q)
            heartRateQuery = nil
        }

        let endDate = Date()
        let activeBuilder = workoutBuilder
        let activeSession = workoutSession
        workoutBuilder = nil
        workoutSession = nil

        if let ws = activeSession, ws.state != .ended {
            ws.end()
        }
        if let builder = activeBuilder {
            builder.endCollection(withEnd: endDate) { _, _ in
                builder.finishWorkout { _, _ in }
            }
        }
        hrSensorStatus = "idle"
    }

    // MARK: - HKWorkoutSessionDelegate & HKLiveWorkoutBuilderDelegate

    func workoutSession(_ workoutSession: HKWorkoutSession, didChangeTo toState: HKWorkoutSessionState, from fromState: HKWorkoutSessionState, date: Date) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if toState == .ended {
                self.hrSensorStatus = "idle"
            } else if toState == .running && self.hrSensorStatus == "idle" {
                self.hrSensorStatus = "streaming"
            }
        }
    }

    func workoutSession(_ workoutSession: HKWorkoutSession, didFailWithError error: Error) {
        DispatchQueue.main.async { [weak self] in
            self?.hrSensorStatus = "unavailable"
            self?.sendHeartRateStatusToPhone(bpm: 0, status: "no_sensor")
        }
    }

    func workoutBuilderDidCollectEvent(_ workoutBuilder: HKLiveWorkoutBuilder) {}

    func workoutBuilder(_ workoutBuilder: HKLiveWorkoutBuilder, didCollectDataOf collectedTypes: Set<HKSampleType>) {}

    private func handleHeartRateSamples(_ samples: [HKSample]?, newAnchor: HKQueryAnchor?) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            if let anchor = newAnchor {
                self.heartRateAnchor = anchor
            }
            guard let quantitySamples = samples as? [HKQuantitySample], !quantitySamples.isEmpty else { return }

            let bpmUnit = HKUnit.count().unitDivided(by: HKUnit.minute())
            var latestValidBpm = 0

            for sample in quantitySamples {
                let bpm = Int(round(sample.quantity.doubleValue(for: bpmUnit)))
                guard bpm >= 30 && bpm <= 245 else { continue }
                latestValidBpm = bpm

                if !self.seenHrSampleIds.contains(sample.uuid) {
                    self.seenHrSampleIds.append(sample.uuid)
                    if self.seenHrSampleIds.count > 250 {
                        self.seenHrSampleIds.removeFirst(self.seenHrSampleIds.count - 250)
                    }
                    self.hrSampleSum += bpm
                    self.hrSampleCount += 1
                    if bpm > self.maxHeartRateBpm {
                        self.maxHeartRateBpm = bpm
                    }
                }
            }

            guard latestValidBpm >= 30 else { return }
            let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
            self.lastHrSampleReceivedMs = nowMs
            self.hrSensorStatus = "streaming"
            self.heartRateBpm = latestValidBpm
            if self.hrSampleCount > 0 {
                self.avgHeartRateBpm = Int(round(Double(self.hrSampleSum) / Double(self.hrSampleCount)))
            }

            if (nowMs - self.lastHrPhoneSendMs) >= 1_000 {
                self.lastHrPhoneSendMs = nowMs
                self.sendHeartRateStatusToPhone(bpm: latestValidBpm, status: "ok")
            }
            if !self.cloudSessionToken.isEmpty && (nowMs - self.lastHrCloudPushMs) >= 5_000 {
                self.lastHrCloudPushMs = nowMs
                self.enqueueCloudWatchCommand(eventType: "SYNC_TELEMETRY_FROM_WATCH", extraValue: nil)
            }
        }
    }

    private func sendHeartRateStatusToPhone(bpm: Int, status: String) {
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        guard session.activationState == .activated, session.isReachable else { return }
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        var msg: [String: Any] = [
            "type": "HR",
            "bpm": bpm,
            "status": status,
            "deviceName": "Smartwatch Deportivo",
            "_ts": nowMs
        ]
        if avgHeartRateBpm >= 30 { msg["avgHeartRateBpm"] = avgHeartRateBpm }
        if maxHeartRateBpm >= 30 { msg["maxHeartRateBpm"] = maxHeartRateBpm }
        session.sendMessage(msg, replyHandler: nil, errorHandler: nil)
    }

    // MARK: - Computed Biometrics (Using Synced athleteWeightKg)

    var walkedMetersInt: Int {
        max(0, Int(round(max(distanceWalkedM, Double(stepsCount) * 0.76))))
    }

    var walkedFeetInt: Int {
        max(0, Int(round(Double(walkedMetersInt) * 3.28084)))
    }

    var walkedMetricString: String {
        if walkedMetersInt >= 1000 {
            return String(format: "%.2f km", Double(walkedMetersInt) / 1000.0)
        }
        return "\(walkedMetersInt) m"
    }

    var walkedImperialString: String {
        let miles = Double(walkedMetersInt) / 1609.344
        if miles >= 0.1 {
            return String(format: "%.2f mi", miles)
        }
        return "\(walkedFeetInt) ft"
    }

    var walkedPrimaryString: String {
        isImperial ? walkedImperialString : walkedMetricString
    }

    var walkedDualString: String {
        isImperial
            ? "\(walkedImperialString) · \(walkedMetricString)"
            : "\(walkedMetricString) · \(walkedImperialString)"
    }

    var activeKcal: Int {
        if arrowCount <= 0 && walkedMetersInt < 10 {
            return max(0, syncedActiveKcal)
        }
        let effectiveWeightKg = (athleteWeightKg >= 25.0 && athleteWeightKg <= 250.0) ? athleteWeightKg : 72.0
        let kcalPerArrow = 0.56 + (max(15.0, bowPoundageLbs) * 0.0165)
        let walkKcal = (Double(walkedMetersInt) / 1000.0) * effectiveWeightKg * 0.78
        return max(0, Int(round(Double(arrowCount) * kcalPerArrow + walkKcal)))
    }

    var currentStatusPillLabel: String {
        let syncedNow = isPhoneConnected || isCloudSynced
        if syncedNow {
            return tr("CONECTADO · LIVE", "SYNCED · LIVE")
        }
        if pendingQueueCount > 0 {
            return tr("COLA OFFLINE (\(pendingQueueCount))", "QUEUED (\(pendingQueueCount))")
        }
        return tr("MODO LOCAL", "LOCAL MODE")
    }

    private func maybeSyncTelemetryToPhone(force: Bool = false) {
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let stepDelta = stepsCount - lastSyncedStepsCount
        if !force && (stepDelta < 2 || (nowMs - lastTelemetrySyncTimeMs) < 2000) {
            return
        }
        lastSyncedStepsCount = stepsCount
        lastTelemetrySyncTimeMs = nowMs
        let walked = walkedMetersInt
        let kcal = activeKcal
        var payloadDict: [String: Any] = [
            "stepsCount": stepsCount,
            "distanceWalkedM": walked,
            "activeKcal": kcal
        ]
        var cmdDict: [String: Any] = [
            "type": "SYNC_TELEMETRY_FROM_WATCH",
            "stepsCount": stepsCount,
            "distanceWalkedM": walked,
            "activeKcal": kcal
        ]
        if heartRateBpm >= 30 && heartRateBpm <= 245 {
            payloadDict["heartRateBpm"] = heartRateBpm
            cmdDict["heartRateBpm"] = heartRateBpm
        }
        if avgHeartRateBpm >= 30 && avgHeartRateBpm <= 245 {
            payloadDict["avgHeartRateBpm"] = avgHeartRateBpm
            cmdDict["avgHeartRateBpm"] = avgHeartRateBpm
        }
        if maxHeartRateBpm >= 30 && maxHeartRateBpm <= 245 {
            payloadDict["maxHeartRateBpm"] = maxHeartRateBpm
            cmdDict["maxHeartRateBpm"] = maxHeartRateBpm
        }
        cmdDict["payload"] = payloadDict
        sendCommandToPhone(cmdDict)
    }

    // MARK: - 3-Digit Pairing UI & 256-Bit Token Handshake (AUD-FB-01, AUD-WATCH-03, AUD-WATCH-07)

    func parsePairingDigits(_ code: String) {
        let chars = Array(code)
        guard chars.count == 3 else { return }
        for i in 0..<3 {
            var d = Int(String(chars[i])) ?? ((i == 0) ? 1 : 0)
            if d < 0 || d > 9 { d = (i == 0) ? 1 : 0 }
            pairingDigits[i] = d
        }
    }

    func generateFreshWatchLinkCode() {
        let curVal = Int(pairingCode) ?? 0
        var nextVal = Int.random(in: 100...999)
        if nextVal == curVal {
            nextVal = 100 + ((nextVal - 99) % 900)
        }
        let fresh = String(format: "%03d", nextVal)
        pairingCode = fresh
        hasPairingCode = true
        parsePairingDigits(fresh)
        linkRequestPublished = false
        linkRequestPublishedAtMs = 0
        userEditedPairingCode = false
        pairingTerminalError = false
        cloudStatusMessage = ""
    }

    func adjustSelectedCodeDigit(delta: Int) {
        guard delta != 0 else { return }
        let step = delta > 0 ? 1 : -1
        let cur = pairingDigits[editDigitPos]
        pairingDigits[editDigitPos] = (cur + step + 10) % 10
        isEditingCode = true
        userEditedPairingCode = true
        cloudStatusMessage = ""
        markUserActivity(isWriteAction: true)
        WKInterfaceDevice.current().play(.click)
    }

    func regenerateWatchLinkCodeInteractive() {
        clearCloudSessionToken()
        generateFreshWatchLinkCode()
        isEditingCode = false
        isCloudSynced = false
        lastRemoteStateSig = ""
        UserDefaults.standard.set(pairingCode, forKey: pairingCodePrefsKey)
        markUserActivity(isWriteAction: true)
        WKInterfaceDevice.current().play(.click)
        publishWatchLinkRequest(targetCode: pairingCode, retriesLeft: 3)
        scheduleNextCloudPoll()
    }

    func commitPairingDigits() {
        if !isEditingCode && !isCloudSynced && linkRequestPublished && cloudSessionToken.isEmpty {
            regenerateWatchLinkCodeInteractive()
            return
        }
        let built = pairingDigits.map { String($0) }.joined()
        guard Self.isValidPairingCode(built) else {
            cloudStatusMessage = tr("CÓDIGO INVÁLIDO", "INVALID CODE")
            return
        }
        let codeChanged = (built != pairingCode)
        pairingCode = built
        hasPairingCode = true
        isEditingCode = false
        pairingTerminalError = false
        cloudStatusMessage = ""
        lastRemoteStateSig = ""
        if codeChanged {
            clearCloudSessionToken()
            linkRequestPublished = false
        }
        markUserActivity(isWriteAction: true)
        UserDefaults.standard.set(built, forKey: pairingCodePrefsKey)
        WKInterfaceDevice.current().play(.success)

        if cloudSessionToken.isEmpty {
            claimPairingTokenIfNeeded()
        } else {
            enqueueCloudWatchCommand(eventType: "SYNC_TELEMETRY_FROM_WATCH", extraValue: nil)
            pollFirestoreCloud()
        }
        scheduleNextCloudPoll()
    }

    func unlinkCloudSession() {
        isEditingCode = false
        pairingTerminalError = false
        isCloudSynced = false
        cloudStatusMessage = ""
        clearCloudSessionToken()
        generateFreshWatchLinkCode()
        UserDefaults.standard.set(pairingCode, forKey: pairingCodePrefsKey)
        WKInterfaceDevice.current().play(.click)
        publishWatchLinkRequest(targetCode: pairingCode, retriesLeft: 3)
    }

    private func saveCloudSessionToken(_ token: String) {
        guard Self.isValidSessionToken(token) else { return }
        cloudSessionToken = token
        pairingTerminalError = false
        UserDefaults.standard.set(token, forKey: sessionTokenPrefsKey)
    }

    private func clearCloudSessionToken() {
        cloudSessionToken = ""
        UserDefaults.standard.removeObject(forKey: sessionTokenPrefsKey)
    }

    func publishWatchLinkRequest(targetCode: String, retriesLeft: Int = 3) {
        guard Self.isValidPairingCode(targetCode),
              cloudSessionToken.isEmpty,
              !isClaimingPairing else { return }
        guard let commitUrl = URL(string: "https://firestore.googleapis.com/v1/projects/archery101010-c0bb4/databases/(default)/documents:commit") else {
            return
        }

        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let reqFields: [String: Any] = [
            "code": ["stringValue": targetCode],
            "watchDeviceId": ["stringValue": watchDeviceId],
            "watchSource": ["stringValue": "WATCHOS"],
            "status": ["stringValue": "PENDING"],
            "sessionToken": ["stringValue": ""],
            "ownerHash": ["stringValue": ""],
            "createdAt": ["integerValue": "\(nowMs)"],
            "updatedAt": ["integerValue": "\(nowMs)"],
            "expiresAt": ["integerValue": "\(nowMs + 840_000)"]
        ]
        let commitPayload: [String: Any] = [
            "writes": [
                [
                    "update": [
                        "name": "projects/archery101010-c0bb4/databases/(default)/documents/watch_link_requests/\(targetCode)",
                        "fields": reqFields
                    ]
                ]
            ]
        ]
        guard let body = try? JSONSerialization.data(withJSONObject: commitPayload) else { return }

        isClaimingPairing = true
        var req = URLRequest(url: commitUrl)
        req.httpMethod = "POST"
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = body

        cloudUrlSession.dataTask(with: req) { [weak self] _, resp, err in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.isClaimingPairing = false
                guard let http = resp as? HTTPURLResponse else {
                    if err != nil {
                        self.cloudStatusMessage = self.tr("SIN CONEXIÓN", "OFFLINE")
                    }
                    return
                }
                if (200..<300).contains(http.statusCode) {
                    if targetCode != self.pairingCode {
                        self.pairingCode = targetCode
                        self.hasPairingCode = true
                        self.parsePairingDigits(targetCode)
                        UserDefaults.standard.set(targetCode, forKey: self.pairingCodePrefsKey)
                    }
                    self.linkRequestPublished = true
                    self.linkRequestPublishedAtMs = nowMs
                    self.pairingTerminalError = false
                    self.cloudStatusMessage = ""
                } else if http.statusCode == 403 && retriesLeft > 0 && !self.userEditedPairingCode {
                    let nextCode = String(format: "%03d", Int.random(in: 100...999))
                    self.publishWatchLinkRequest(targetCode: nextCode, retriesLeft: retriesLeft - 1)
                }
            }
        }.resume()
    }

    private func scrubClaimedWatchLinkRequest(claimedCode: String) {
        guard Self.isValidPairingCode(claimedCode) else { return }
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let scrubUrlStr = "https://firestore.googleapis.com/v1/projects/archery101010-c0bb4/databases/(default)/documents/watch_link_requests/\(claimedCode)?updateMask.fieldPaths=status&updateMask.fieldPaths=sessionToken&updateMask.fieldPaths=updatedAt&currentDocument.exists=true"
        let scrubFields: [String: Any] = [
            "status": ["stringValue": "CLAIMED"],
            "sessionToken": ["stringValue": ""],
            "updatedAt": ["integerValue": "\(nowMs)"]
        ]
        guard let url = URL(string: scrubUrlStr),
              let body = try? JSONSerialization.data(withJSONObject: ["fields": scrubFields]) else {
            return
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("PATCH", forHTTPHeaderField: "X-HTTP-Method-Override")
        req.httpBody = body
        cloudUrlSession.dataTask(with: req) { _, _, _ in }.resume()
    }

    func claimPairingTokenIfNeeded() {
        guard hasPairingCode,
              Self.isValidPairingCode(pairingCode),
              cloudSessionToken.isEmpty,
              !isClaimingPairing,
              !pairingTerminalError else { return }

        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let targetCode = pairingCode

        // 1. Smart-TV reverse pairing: publish watch_link_requests/{code} if not published or nearing 14m expiry
        if !userEditedPairingCode && (!linkRequestPublished || (nowMs - linkRequestPublishedAtMs) >= 780_000) {
            publishWatchLinkRequest(targetCode: targetCode, retriesLeft: 3)
            return
        }

        // 2. Poll watch_link_requests/{code} for phone approval (APPROVED + 256-bit sessionToken)
        guard let reqUrl = URL(string: "https://firestore.googleapis.com/v1/projects/archery101010-c0bb4/databases/(default)/documents/watch_link_requests/\(targetCode)") else {
            return
        }
        isClaimingPairing = true
        var reqGet = URLRequest(url: reqUrl)
        reqGet.httpMethod = "GET"
        reqGet.cachePolicy = .reloadIgnoringLocalCacheData

        cloudUrlSession.dataTask(with: reqGet) { [weak self] data, resp, err in
            DispatchQueue.main.async {
                guard let self = self else { return }
                guard let http = resp as? HTTPURLResponse else {
                    self.isClaimingPairing = false
                    if err != nil {
                        self.cloudStatusMessage = self.tr("SIN CONEXIÓN", "OFFLINE")
                    }
                    return
                }

                if http.statusCode == 200,
                   let data = data,
                   let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                   let fields = root["fields"] as? [String: Any] {
                    let statusVal = ((fields["status"] as? [String: Any])?["stringValue"] as? String) ?? ""
                    let approvedTok = ((fields["sessionToken"] as? [String: Any])?["stringValue"] as? String) ?? ""
                    if statusVal == "APPROVED" && Self.isValidSessionToken(approvedTok) {
                        self.isClaimingPairing = false
                        self.linkRequestPublished = false
                        self.userEditedPairingCode = false
                        self.saveCloudSessionToken(approvedTok)
                        self.scrubClaimedWatchLinkRequest(claimedCode: targetCode)
                        self.isCloudSynced = true
                        self.cloudStatusMessage = ""
                        if self.screenIndex == 0 && !self.isEditingCode {
                            self.screenIndex = 1
                        }
                        WKInterfaceDevice.current().play(.success)
                        self.enqueueCloudWatchCommand(eventType: "SYNC_TELEMETRY_FROM_WATCH", extraValue: nil)
                        self.pollFirestoreCloud()
                        return
                    }
                    if statusVal == "PENDING" && !self.userEditedPairingCode {
                        self.isClaimingPairing = false
                        self.linkRequestPublished = true
                        self.cloudStatusMessage = ""
                        return
                    }
                } else if (http.statusCode == 403 || http.statusCode == 404) && !self.userEditedPairingCode {
                    self.isClaimingPairing = false
                    self.linkRequestPublished = false
                    self.publishWatchLinkRequest(targetCode: targetCode, retriesLeft: 3)
                    return
                }

                if !self.userEditedPairingCode {
                    self.isClaimingPairing = false
                    return
                }

                // 3. Fallback for manually edited 3-digit codes: check watch_pairings/{code}, else publish watch_link_requests/{code}
                self.checkLegacyWatchPairingDoc(targetCode: targetCode)
            }
        }.resume()
    }

    private func checkLegacyWatchPairingDoc(targetCode: String) {
        guard let getUrl = URL(string: "https://firestore.googleapis.com/v1/projects/archery101010-c0bb4/databases/(default)/documents/watch_pairings/\(targetCode)") else {
            isClaimingPairing = false
            return
        }

        var getReq = URLRequest(url: getUrl)
        getReq.httpMethod = "GET"
        getReq.cachePolicy = .reloadIgnoringLocalCacheData

        cloudUrlSession.dataTask(with: getReq) { [weak self] data, resp, err in
            DispatchQueue.main.async {
                guard let self = self else { return }
                guard let http = resp as? HTTPURLResponse else {
                    self.isClaimingPairing = false
                    if err != nil {
                        self.cloudStatusMessage = self.tr("SIN CONEXIÓN", "OFFLINE")
                    }
                    return
                }

                if http.statusCode == 404 {
                    self.isClaimingPairing = false
                    self.userEditedPairingCode = false
                    self.publishWatchLinkRequest(targetCode: targetCode, retriesLeft: 0)
                    return
                }

                if http.statusCode == 403 {
                    self.isClaimingPairing = false
                    self.isCloudSynced = false
                    self.pairingTerminalError = true
                    self.cloudStatusMessage = self.tr("CÓDIGO EXPIRADO", "CODE EXPIRED")
                    return
                }

                guard http.statusCode == 200,
                      let data = data,
                      let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let fields = root["fields"] as? [String: Any],
                      let tokNode = fields["sessionToken"] as? [String: Any],
                      let candidateToken = tokNode["stringValue"] as? String,
                      Self.isValidSessionToken(candidateToken) else {
                    self.isClaimingPairing = false
                    self.isCloudSynced = false
                    self.pairingTerminalError = true
                    self.cloudStatusMessage = self.tr("CÓDIGO INVÁLIDO", "INVALID CODE")
                    return
                }

                self.executeSingleUsePairingClaim(pairingCode: targetCode, sessionToken: candidateToken)
            }
        }.resume()
    }

    private func executeSingleUsePairingClaim(pairingCode: String, sessionToken: String) {
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let claimUrlStr = "https://firestore.googleapis.com/v1/projects/archery101010-c0bb4/databases/(default)/documents/watch_pairings/\(pairingCode)?updateMask.fieldPaths=claimed&updateMask.fieldPaths=watchDeviceId&updateMask.fieldPaths=watchSource&updateMask.fieldPaths=updatedAt&currentDocument.exists=true"
        let claimFields: [String: Any] = [
            "claimed": ["booleanValue": true],
            "watchDeviceId": ["stringValue": watchDeviceId],
            "watchSource": ["stringValue": "WATCHOS"],
            "updatedAt": ["integerValue": "\(nowMs)"]
        ]
        guard let url = URL(string: claimUrlStr),
              let body = try? JSONSerialization.data(withJSONObject: ["fields": claimFields]) else {
            isClaimingPairing = false
            return
        }

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("PATCH", forHTTPHeaderField: "X-HTTP-Method-Override")
        req.httpBody = body

        cloudUrlSession.dataTask(with: req) { [weak self] _, resp, _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.isClaimingPairing = false
                guard let http = resp as? HTTPURLResponse else {
                    self.cloudStatusMessage = self.tr("SIN CONEXIÓN", "OFFLINE")
                    return
                }
                if (200..<300).contains(http.statusCode) {
                    self.saveCloudSessionToken(sessionToken)
                    self.isCloudSynced = true
                    self.cloudStatusMessage = ""
                    self.enqueueCloudWatchCommand(eventType: "SYNC_TELEMETRY_FROM_WATCH", extraValue: nil)
                    self.pollFirestoreCloud()
                    self.processPendingCloudCmdQueue()
                } else if http.statusCode == 403 || http.statusCode == 404 {
                    self.isCloudSynced = false
                    self.pairingTerminalError = true
                    self.cloudStatusMessage = (http.statusCode == 404)
                        ? self.tr("CÓDIGO INVÁLIDO", "INVALID CODE")
                        : self.tr("CÓDIGO EXPIRADO", "CODE EXPIRED")
                }
            }
        }.resume()
    }

    // MARK: - Persistent Serial FIFO Cloud Command Queue (AUD-WATCH-03)

    private func loadPersistedCloudCmdQueue() {
        guard let rawData = UserDefaults.standard.data(forKey: fifoQueuePrefsKey),
              let decoded = try? JSONDecoder().decode([QueuedCloudWatchCommand].self, from: rawData) else {
            pendingCloudCmdQueue = []
            pendingQueueCount = 0
            return
        }
        pendingCloudCmdQueue = Array(decoded.suffix(maxCloudQueueSize))
        pendingQueueCount = pendingCloudCmdQueue.count
    }

    private func persistCloudCmdQueue() {
        pendingQueueCount = pendingCloudCmdQueue.count
        if pendingCloudCmdQueue.isEmpty {
            UserDefaults.standard.removeObject(forKey: fifoQueuePrefsKey)
            return
        }
        if let data = try? JSONEncoder().encode(pendingCloudCmdQueue) {
            UserDefaults.standard.set(data, forKey: fifoQueuePrefsKey)
        }
    }

    private func enqueueCloudWatchCommand(
        eventType: String,
        extraValue: String?,
        explicitDelta: Int? = nil,
        explicitCalibrateAt: Int64? = nil,
        explicitZeroVec: [Double]? = nil,
        explicitCmdId: String? = nil,
        explicitCmdSeq: Int64? = nil,
        explicitNowMs: Int64? = nil
    ) {
        guard hasPairingCode || !cloudSessionToken.isEmpty else { return }
        let nowMs = explicitNowMs ?? Int64(Date().timeIntervalSince1970 * 1000)
        let seq = explicitCmdSeq ?? nextCmdSequence()
        let cmdId = explicitCmdId ?? "wos-\(nowMs)-\(seq)"

        let safeExtra: String?
        if eventType == "ANALYSIS_SHOT", let rawShot = extraValue {
            safeExtra = String(rawShot.prefix(3500))
        } else {
            safeExtra = extraValue
        }

        let item = QueuedCloudWatchCommand(
            cmdId: cmdId,
            cmdSeq: seq,
            createdAtMs: nowMs,
            eventType: eventType,
            extraValue: safeExtra,
            delta: explicitDelta,
            totalScore: max(0, min(100_000, totalScore)),
            stepsCount: max(0, min(1_000_000, stepsCount)),
            distanceWalkedM: max(0, min(1_000_000, walkedMetersInt)),
            activeKcal: max(0, min(100_000, activeKcal)),
            heartRateBpm: (heartRateBpm >= 30 && heartRateBpm <= 245) ? heartRateBpm : 0,
            avgHeartRateBpm: (avgHeartRateBpm >= 30 && avgHeartRateBpm <= 245) ? avgHeartRateBpm : 0,
            maxHeartRateBpm: (maxHeartRateBpm >= 30 && maxHeartRateBpm <= 245) ? maxHeartRateBpm : 0,
            enabled: (eventType == "TOGGLE_AUTO_DETECT") ? autoDetectEnabled : nil,
            sensitivityLevel: (eventType == "TOGGLE_AUTO_DETECT" || eventType == "SET_SENSITIVITY") ? sensitivityLevel : nil,
            calibrateZeroAt: explicitCalibrateAt,
            zeroGravityVec: explicitZeroVec
        )

        // Coalesce back-to-back pure telemetry items while preserving every shot/score/end/finish command strictly in FIFO order
        if eventType != "SYNC_TELEMETRY_FROM_WATCH" {
            latestMutatingCloudCmdId = cmdId
        }
        if eventType == "SYNC_TELEMETRY_FROM_WATCH",
           let lastIdx = pendingCloudCmdQueue.indices.last,
           !(lastIdx == 0 && isSendingCloudCmd),
           pendingCloudCmdQueue[lastIdx].eventType == "SYNC_TELEMETRY_FROM_WATCH" {
            pendingCloudCmdQueue[lastIdx] = item
        } else {
            if pendingCloudCmdQueue.count >= maxCloudQueueSize {
                pendingCloudCmdQueue.removeFirst()
            }
            pendingCloudCmdQueue.append(item)
        }
        persistCloudCmdQueue()
        processPendingCloudCmdQueue()
    }

    private func processPendingCloudCmdQueue() {
        guard !isSendingCloudCmd, let head = pendingCloudCmdQueue.first else { return }
        if cloudSessionToken.isEmpty {
            if hasPairingCode && !pairingTerminalError {
                claimPairingTokenIfNeeded()
            }
            return
        }
        guard Self.isValidSessionToken(cloudSessionToken) else {
            clearCloudSessionToken()
            return
        }

        isSendingCloudCmd = true
        let activeToken = cloudSessionToken
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)

        var cmdFields: [String: Any] = [
            "type": ["stringValue": String(head.eventType.prefix(40))],
            "cmdId": ["stringValue": head.cmdId],
            "_cmdId": ["stringValue": head.cmdId],
            "_ts": ["integerValue": "\(head.createdAtMs)"]
        ]

        switch head.eventType {
        case "INCREMENT_ARROW":
            cmdFields["delta"] = ["integerValue": "\(head.delta ?? 1)"]
            cmdFields["source"] = ["stringValue": String((head.extraValue ?? "watch_manual").prefix(32))]
            if head.heartRateBpm >= 30 {
                cmdFields["heartRateBpm"] = ["integerValue": "\(head.heartRateBpm)"]
            }
        case "DECREMENT_ARROW":
            cmdFields["delta"] = ["integerValue": "\(head.delta ?? -1)"]
            cmdFields["source"] = ["stringValue": "watch_manual"]
            cmdFields["totalScore"] = ["integerValue": "\(head.totalScore)"]
        case "SCORE_INPUT":
            if let val = head.extraValue {
                cmdFields["value"] = ["stringValue": String(val.prefix(12))]
            }
            cmdFields["totalScore"] = ["integerValue": "\(head.totalScore)"]
        case "UNDO_ARROW":
            cmdFields["totalScore"] = ["integerValue": "\(head.totalScore)"]
        case "TOGGLE_AUTO_DETECT":
            cmdFields["enabled"] = ["booleanValue": head.enabled ?? false]
            cmdFields["sensitivityLevel"] = ["integerValue": "\(head.sensitivityLevel ?? 1)"]
        case "SET_SENSITIVITY":
            cmdFields["sensitivityLevel"] = ["integerValue": "\(head.sensitivityLevel ?? 1)"]
        case "ANALYSIS_MANUAL_START", "ANALYSIS_MANUAL_STOP":
            cmdFields["ts"] = ["integerValue": "\(head.createdAtMs)"]
            cmdFields["source"] = ["stringValue": "watch_manual"]
        case "ANALYSIS_SHOT":
            if let shotJson = head.extraValue {
                cmdFields["analysisShotJson"] = ["stringValue": String(shotJson.prefix(3500))]
            }
            if head.heartRateBpm >= 30 {
                cmdFields["heartRateBpm"] = ["integerValue": "\(head.heartRateBpm)"]
            }
        case "ANALYSIS_ZERO_VECTOR":
            if let vec = head.zeroGravityVec, vec.count == 3,
               let vecData = try? JSONSerialization.data(withJSONObject: vec),
               let vecJson = String(data: vecData, encoding: .utf8) {
                cmdFields["analysisShotJson"] = ["stringValue": String(vecJson.prefix(240))]
            }
        case "SYNC_TELEMETRY_FROM_WATCH":
            cmdFields["stepsCount"] = ["integerValue": "\(head.stepsCount)"]
            cmdFields["distanceWalkedM"] = ["integerValue": "\(head.distanceWalkedM)"]
            cmdFields["activeKcal"] = ["integerValue": "\(head.activeKcal)"]
            if head.heartRateBpm >= 30 {
                cmdFields["heartRateBpm"] = ["integerValue": "\(head.heartRateBpm)"]
            }
            if head.avgHeartRateBpm >= 30 {
                cmdFields["avgHeartRateBpm"] = ["integerValue": "\(head.avgHeartRateBpm)"]
            }
            if head.maxHeartRateBpm >= 30 {
                cmdFields["maxHeartRateBpm"] = ["integerValue": "\(head.maxHeartRateBpm)"]
            }
        default:
            break
        }

        // Strict isValidWatchTelemetryUpdate whitelist
        var docFields: [String: Any] = [
            "lastWatchCmd": ["mapValue": ["fields": cmdFields]],
            "lastWatchCmdId": ["stringValue": head.cmdId],
            "lastWatchCmdSeq": ["integerValue": "\(head.cmdSeq)"],
            "watchStepsCount": ["integerValue": "\(head.stepsCount)"],
            "watchDistanceM": ["integerValue": "\(head.distanceWalkedM)"],
            "watchCaloriesKcal": ["integerValue": "\(head.activeKcal)"],
            "watchHeartbeatAt": ["integerValue": "\(nowMs)"],
            "watchSource": ["stringValue": "WATCHOS"],
            "watchDeviceId": ["stringValue": watchDeviceId],
            "updatedAt": ["integerValue": "\(nowMs)"]
        ]
        var maskPaths = [
            "lastWatchCmd", "lastWatchCmdId", "lastWatchCmdSeq",
            "watchStepsCount", "watchDistanceM", "watchCaloriesKcal",
            "watchHeartbeatAt", "watchSource", "watchDeviceId", "updatedAt"
        ]

        if head.heartRateBpm >= 30 && head.heartRateBpm <= 245 {
            docFields["watchHeartRateBpm"] = ["integerValue": "\(head.heartRateBpm)"]
            maskPaths.append("watchHeartRateBpm")
        }
        if head.avgHeartRateBpm >= 30 && head.avgHeartRateBpm <= 245 {
            docFields["watchAvgHeartRateBpm"] = ["integerValue": "\(head.avgHeartRateBpm)"]
            maskPaths.append("watchAvgHeartRateBpm")
        }
        if head.maxHeartRateBpm >= 30 && head.maxHeartRateBpm <= 245 {
            docFields["watchMaxHeartRateBpm"] = ["integerValue": "\(head.maxHeartRateBpm)"]
            maskPaths.append("watchMaxHeartRateBpm")
        }
        if let calAt = head.calibrateZeroAt, calAt > 0 {
            docFields["calibrateZeroAt"] = ["integerValue": "\(calAt)"]
            maskPaths.append("calibrateZeroAt")
        }
        if let zeroVec = head.zeroGravityVec, zeroVec.count == 3 {
            docFields["zeroGravityVec"] = [
                "arrayValue": [
                    "values": zeroVec.map { ["doubleValue": max(-100_000.0, min(100_000.0, $0))] }
                ]
            ]
            maskPaths.append("zeroGravityVec")
        }

        let maskQuery = maskPaths.map { "updateMask.fieldPaths=\($0)" }.joined(separator: "&")
        let urlStr = "https://firestore.googleapis.com/v1/projects/archery101010-c0bb4/databases/(default)/documents/watch_sessions/\(activeToken)?\(maskQuery)&currentDocument.exists=true"
        guard let url = URL(string: urlStr),
              let body = try? JSONSerialization.data(withJSONObject: ["fields": docFields]) else {
            isSendingCloudCmd = false
            return
        }

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.cachePolicy = .reloadIgnoringLocalCacheData
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("PATCH", forHTTPHeaderField: "X-HTTP-Method-Override")
        req.httpBody = body

        cloudUrlSession.dataTask(with: req) { [weak self] _, resp, _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                guard let http = resp as? HTTPURLResponse else {
                    self.isSendingCloudCmd = false
                    self.isCloudSynced = false
                    return
                }

                if (200..<300).contains(http.statusCode) {
                    if let first = self.pendingCloudCmdQueue.first, first.cmdId == head.cmdId {
                        self.pendingCloudCmdQueue.removeFirst()
                        self.persistCloudCmdQueue()
                    }
                    self.isSendingCloudCmd = false
                    self.isCloudSynced = true
                    self.cloudStatusMessage = ""

                    if !self.pendingCloudCmdQueue.isEmpty {
                        // Space consecutive Cloud command writes >= 650ms apart so Firestore onSnapshot never coalesces queued shots
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.65) { [weak self] in
                            self?.processPendingCloudCmdQueue()
                        }
                    }
                } else if http.statusCode == 403 || http.statusCode == 404 {
                    self.isSendingCloudCmd = false
                    self.isCloudSynced = false
                    if http.statusCode == 403 && WCSession.isSupported()
                        && WCSession.default.activationState == .activated
                        && WCSession.default.isReachable {
                        // Active WCSession phone may have bound watch_sessions/{token}.watchDeviceId to a prior watch or install:
                        // request immediate native watchDeviceId rebind without locking out cloud sync.
                        self.pairingTerminalError = false
                        let reqNowMs = Int64(Date().timeIntervalSince1970 * 1000)
                        WCSession.default.sendMessage([
                            "type": "REQUEST_STATE",
                            "watchDeviceId": self.watchDeviceId,
                            "rebindWatchDeviceId": self.watchDeviceId,
                            "watchSource": "WATCHOS",
                            "_ts": reqNowMs
                        ], replyHandler: { [weak self] reply in
                            self?.handleIncomingPhoneContext(reply)
                        }, errorHandler: nil)
                    } else {
                        self.clearCloudSessionToken()
                        self.pairingTerminalError = true
                        self.cloudStatusMessage = (http.statusCode == 404)
                            ? self.tr("SESIÓN CERRADA", "SESSION CLOSED")
                            : self.tr("SESIÓN EXPIRADA", "SESSION EXPIRED")
                    }
                } else {
                    self.isSendingCloudCmd = false
                    self.isCloudSynced = false
                }
            }
        }.resume()
    }

    // MARK: - Adaptive Cloud Polling (`watch_sessions/<cloudSessionToken>`)

    private func currentAdaptivePollIntervalMs(nowMs: Int64) -> Int64 {
        if analysisMode {
            return manualAnalysisRecording ? 1_200 : 1_800
        }
        if cloudSessionToken.isEmpty {
            return screenIndex == 0 ? 2_500 : 5_500
        }
        let idleMs = max(0, nowMs - lastActivityMs)
        if idleMs < 90_000 {
            return 8_000
        } else if idleMs < 300_000 {
            return 20_000
        }
        return 45_000
    }

    private func scheduleNextCloudPoll() {
        let scheduleWork = { [weak self] in
            guard let self = self else { return }
            self.cloudPollTimer?.invalidate()
            let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
            let intervalMs = self.currentAdaptivePollIntervalMs(nowMs: nowMs)
            let elapsedMs = self.lastCloudPollMs > 0 ? max(0, nowMs - self.lastCloudPollMs) : 0
            let waitMs = max(600, intervalMs - elapsedMs)
            let timer = Timer.scheduledTimer(withTimeInterval: Double(waitMs) / 1000.0, repeats: false) { [weak self] _ in
                guard let self = self else { return }
                if !self.isEditingCode && !self.pairingTerminalError {
                    if !self.cloudSessionToken.isEmpty {
                        if !self.pendingCloudCmdQueue.isEmpty {
                            self.processPendingCloudCmdQueue()
                        } else {
                            self.pollFirestoreCloud()
                        }
                    } else if self.hasPairingCode {
                        self.claimPairingTokenIfNeeded()
                    }
                }
                self.scheduleNextCloudPoll()
            }
            timer.tolerance = min(1.0, (Double(waitMs) / 1000.0) * 0.1)
            self.cloudPollTimer = timer
        }
        if Thread.isMainThread {
            scheduleWork()
        } else {
            DispatchQueue.main.async(execute: scheduleWork)
        }
    }

    func markUserActivity(isWriteAction: Bool = false) {
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        lastActivityMs = nowMs
        if isWriteAction {
            lastLocalActionMs = nowMs
        } else if !isEditingCode && !pairingTerminalError && (nowMs - lastLocalActionMs) >= 3_500 {
            if lastCloudPollMs == 0 || (nowMs - lastCloudPollMs) >= 8_000 {
                if !cloudSessionToken.isEmpty {
                    pollFirestoreCloud()
                } else if hasPairingCode {
                    claimPairingTokenIfNeeded()
                }
            }
        }
        scheduleNextCloudPoll()
    }

    private func startCloudPollingTimer() {
        scheduleNextCloudPoll()
    }

    func pollFirestoreCloud() {
        if cloudSessionToken.isEmpty {
            if hasPairingCode && !pairingTerminalError {
                claimPairingTokenIfNeeded()
            }
            return
        }
        if isSendingCloudCmd {
            return
        }
        let nowCheckMs = Int64(Date().timeIntervalSince1970 * 1000)
        if isPollingCloud && (nowCheckMs - pollInFlightStartedMs) < 10_000 {
            return
        }
        guard Self.isValidSessionToken(cloudSessionToken),
              let url = URL(string: "https://firestore.googleapis.com/v1/projects/archery101010-c0bb4/databases/(default)/documents/watch_sessions/\(cloudSessionToken)") else {
            return
        }
        isPollingCloud = true
        pollInFlightStartedMs = nowCheckMs
        lastCloudPollMs = nowCheckMs

        var req = URLRequest(url: url)
        req.httpMethod = "GET"
        req.cachePolicy = .reloadIgnoringLocalCacheData

        cloudUrlSession.dataTask(with: req) { [weak self] data, resp, _ in
            guard let self = self else { return }
            defer {
                DispatchQueue.main.async {
                    self.isPollingCloud = false
                }
            }
            guard let http = resp as? HTTPURLResponse else { return }
            if http.statusCode == 200,
               let data = data,
               let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let fields = root["fields"] as? [String: Any] {
                func fsInt(_ key: String, _ fallback: Int) -> Int {
                    guard let node = fields[key] as? [String: Any] else { return fallback }
                    if let s = node["integerValue"] as? String, let n = Int(s) { return n }
                    if let d = node["doubleValue"] as? Double { return Int(round(d)) }
                    return fallback
                }
                func fsInt64(_ key: String, _ fallback: Int64) -> Int64 {
                    guard let node = fields[key] as? [String: Any] else { return fallback }
                    if let s = node["integerValue"] as? String, let n = Int64(s) { return n }
                    if let d = node["doubleValue"] as? Double, d.isFinite { return Int64(d) }
                    return fallback
                }
                func fsDouble(_ key: String, _ fallback: Double) -> Double {
                    guard let node = fields[key] as? [String: Any] else { return fallback }
                    if let d = node["doubleValue"] as? Double { return d }
                    if let s = node["integerValue"] as? String, let n = Double(s) { return n }
                    return fallback
                }
                func fsBool(_ key: String, _ fallback: Bool) -> Bool {
                    guard let node = fields[key] as? [String: Any],
                          let b = node["booleanValue"] as? Bool else { return fallback }
                    return b
                }
                let activeNode = fields["sessionActive"] as? [String: Any]
                let sessionActive = (activeNode?["booleanValue"] as? Bool) ?? true
                let sidNode = fields["sessionId"] as? [String: Any]
                let incomingSid = (sidNode?["stringValue"] as? String) ?? ""

                var hasEndArrowsField = false
                var parsedEndArrows: [String] = []
                if let arrNode = fields["currentEndArrows"] as? [String: Any],
                   let av = arrNode["arrayValue"] as? [String: Any] {
                    hasEndArrowsField = true
                    if let vals = av["values"] as? [[String: Any]] {
                        for item in vals {
                            if let sv = item["stringValue"] as? String {
                                parsedEndArrows.append(sv)
                            }
                        }
                    }
                }
                let endArrowsJoined = parsedEndArrows.joined(separator: ",")

                DispatchQueue.main.async {
                    self.isCloudSynced = true
                    self.cloudStatusMessage = ""
                    let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
                    let fsArrows = fsInt("arrowsCount", self.arrowCount)
                    let fsScore = fsInt("totalScore", self.totalScore)
                    let fsEnd = max(1, fsInt("currentEnd", self.currentEnd))
                    let fsDistM = fsInt("distanceM", self.distanceM)
                    let fsPerEnd = max(1, fsInt("arrowsPerEnd", self.arrowsPerEnd))
                    let fsEnds = max(1, fsInt("totalEnds", self.endsCount))
                    let fsSens = max(0, min(2, fsInt("sensitivityLevel", self.sensitivityLevel)))
                    let fsPoundage = fsDouble("bowPoundageLbs", self.bowPoundageLbs)
                    let ptStr = ((fields["practiceType"] as? [String: Any])?["stringValue"] as? String) ?? ""
                    let btStr = ((fields["bowType"] as? [String: Any])?["stringValue"] as? String) ?? ""
                    let fsAnalysis = fsBool("analysisMode", ptStr == "Análisis")
                    let fsAuto = fsBool("autoDetectEnabled", self.autoDetectEnabled)
                    let calJson = ((fields["analysisCalibrationJson"] as? [String: Any])?["stringValue"] as? String) ?? ""
                    let fsUpdatedAt = fsInt64("updatedAt", 0)

                    let remoteSig = "\(sessionActive ? 1 : 0)|\(incomingSid)|\(fsArrows)|\(fsScore)|\(fsEnd)|\(endArrowsJoined)|\(fsDistM)|\(fsPerEnd)|\(fsEnds)|\(fsSens)|\(fsAnalysis ? 1 : 0)|\(fsAuto ? 1 : 0)|\(calJson)"
                    if self.lastRemoteStateSig.isEmpty {
                        self.lastRemoteStateSig = remoteSig
                    } else if self.lastRemoteStateSig != remoteSig {
                        self.lastRemoteStateSig = remoteSig
                        self.lastActivityMs = nowMs
                        self.scheduleNextCloudPoll()
                    }

                    let fsLastCmdId = ((fields["lastWatchCmdId"] as? [String: Any])?["stringValue"] as? String) ?? ""
                    let queueEmpty = self.pendingCloudCmdQueue.isEmpty && !self.isSendingCloudCmd
                    if queueEmpty && !self.latestMutatingCloudCmdId.isEmpty && fsLastCmdId == self.latestMutatingCloudCmdId && fsArrows == self.arrowCount {
                        self.latestMutatingCloudCmdId = ""
                    }
                    let protectWindowMs: Int64 = self.latestMutatingCloudCmdId.isEmpty ? 3_500 : 25_000
                    let hasUnflushedLocalWrites = !queueEmpty || ((nowMs - self.lastLocalActionMs) < protectWindowMs)

                    if !sessionActive {
                        if !hasUnflushedLocalWrites && (self.arrowCount > 0 || self.totalScore > 0 || self.stepsCount > 0 || !self.currentSessionId.isEmpty) {
                            self.stopHeartRateStreaming()
                            self.resetSessionCounters(newSessionId: "")
                        }
                        return
                    }

                    if !incomingSid.isEmpty && !self.currentSessionId.isEmpty && incomingSid != self.currentSessionId {
                        if !hasUnflushedLocalWrites {
                            self.resetSessionCounters(newSessionId: incomingSid)
                        }
                    } else if !incomingSid.isEmpty && self.currentSessionId.isEmpty {
                        self.currentSessionId = incomingSid
                        UserDefaults.standard.set(incomingSid, forKey: "currentSessionId")
                    }

                    if sessionActive && (!incomingSid.isEmpty || fsArrows > 0 || fsAnalysis) && self.workoutSession == nil {
                        self.startHeartRateStreamingIfSupported()
                    }

                    if !hasUnflushedLocalWrites {
                        self.arrowCount = fsArrows
                        self.totalScore = fsScore
                        self.currentEnd = fsEnd
                        if hasEndArrowsField {
                            self.currentEndArrows = parsedEndArrows
                        }
                        self.sensitivityLevel = fsSens
                        UserDefaults.standard.set(fsSens, forKey: "sensitivityLevel")
                    }

                    self.distanceM = max(5, fsDistM)
                    self.arrowsPerEnd = fsPerEnd
                    self.endsCount = fsEnds
                    if fsPoundage >= 10.0 && fsPoundage <= 200.0 {
                        self.bowPoundageLbs = fsPoundage
                    }
                    if !ptStr.isEmpty {
                        self.practiceTypeStr = ptStr
                        UserDefaults.standard.set(ptStr, forKey: self.practiceTypePrefsKey)
                    }
                    if !btStr.isEmpty {
                        self.bowTypeStr = btStr
                    }

                    let prevAuto = self.autoDetectEnabled
                    let prevAnalysis = self.analysisMode
                    self.autoDetectEnabled = fsAuto
                    if prevAuto != fsAuto {
                        UserDefaults.standard.set(fsAuto, forKey: "autoDetectEnabled_v2")
                    }
                    if prevAnalysis != fsAnalysis {
                        self.analysisMode = fsAnalysis
                        if fsAnalysis && self.screenIndex == 0 {
                            self.screenIndex = 1
                        } else if !fsAnalysis {
                            self.manualAnalysisRecording = false
                            self.manualStartPhoneTs = 0
                            self.manualTimer?.invalidate()
                        }
                    }
                    if prevAnalysis != fsAnalysis || prevAuto != fsAuto {
                        self.syncShotDetectionMotionSensors()
                    }

                    if !calJson.isEmpty {
                        self.applyCalibrationJson(calJson, nowMs: nowMs, phoneUpdatedAtMs: fsUpdatedAt, defaultLagMs: 350)
                    }

                    let cloudWalk = Double(fsInt("distanceWalkedM", 0))
                    if cloudWalk > self.distanceWalkedM {
                        self.distanceWalkedM = cloudWalk
                    }
                    let cloudKcal = fsInt("caloriesBurnedKcal", -1)
                    if cloudKcal > self.syncedActiveKcal {
                        self.syncedActiveKcal = cloudKcal
                    }
                }
            } else if http.statusCode == 403 || http.statusCode == 404 {
                DispatchQueue.main.async {
                    self.isCloudSynced = false
                    if http.statusCode == 403 && WCSession.isSupported()
                        && WCSession.default.activationState == .activated
                        && WCSession.default.isReachable {
                        self.pairingTerminalError = false
                        let reqNowMs = Int64(Date().timeIntervalSince1970 * 1000)
                        WCSession.default.sendMessage([
                            "type": "REQUEST_STATE",
                            "watchDeviceId": self.watchDeviceId,
                            "rebindWatchDeviceId": self.watchDeviceId,
                            "watchSource": "WATCHOS",
                            "_ts": reqNowMs
                        ], replyHandler: { [weak self] reply in
                            self?.handleIncomingPhoneContext(reply)
                        }, errorHandler: nil)
                    } else {
                        self.clearCloudSessionToken()
                        self.pairingTerminalError = true
                        self.cloudStatusMessage = (http.statusCode == 404)
                            ? self.tr("SESIÓN CERRADA", "SESSION CLOSED")
                            : self.tr("SESIÓN EXPIRADA", "SESSION EXPIRED")
                    }
                }
            }
        }.resume()
    }

    // MARK: - Analysis Mode & Shot Recording

    private func applyCalibrationJson(
        _ calJson: String,
        nowMs: Int64,
        phoneUpdatedAtMs: Int64 = 0,
        defaultLagMs: Int64 = 0
    ) {
        guard !calJson.isEmpty,
              let calData = calJson.data(using: .utf8),
              let calObj = try? JSONSerialization.jsonObject(with: calData) as? [String: Any] else {
            return
        }
        if let bt = calObj["bowType"] as? String, !bt.isEmpty { bowTypeStr = bt }
        if let bw = calObj["bowWrist"] as? String, (bw == "LEFT" || bw == "RIGHT") { bowWristStr = bw }
        if let ss = (calObj["settleScale"] as? Double) ?? (calObj["settleScale"] as? NSNumber)?.doubleValue,
           ss.isFinite {
            syncedSettleScale = max(0.55, min(1.45, ss))
        }
        if let wKg = (calObj["athleteWeightKg"] as? Double) ?? (calObj["weightKg"] as? Double),
           wKg >= 25.0 && wKg <= 250.0 {
            athleteWeightKg = wKg
            UserDefaults.standard.set(wKg, forKey: weightKgPrefsKey)
        }
        if let rawVec = calObj["zeroGravityVec"] as? [Double],
           let normVec = Self.normalizeZeroVecToMs2(rawVec) {
            calibratedZeroVec = normVec
        } else if let rawNums = calObj["zeroGravityVec"] as? [NSNumber],
                  let normVec = Self.normalizeZeroVecToMs2(rawNums.map { $0.doubleValue }) {
            calibratedZeroVec = normVec
        }

        let reqStart = (calObj["manualStartAt"] as? Int64) ?? Int64((calObj["manualStartAt"] as? Double) ?? 0)
        let reqStop = (calObj["manualStopAt"] as? Int64) ?? Int64((calObj["manualStopAt"] as? Double) ?? 0)
        let isWatchOriginatedStart = (calObj["manualStartSource"] as? String) == "watch"
        let reqCal = (calObj["calibrateZeroAt"] as? Int64) ?? Int64((calObj["calibrateZeroAt"] as? Double) ?? 0)

        if reqCal > 0 && reqCal != lastHandledCalibrateAt {
            let calFresh = phoneUpdatedAtMs > 0 ? (phoneUpdatedAtMs - reqCal) <= 20_000 : abs(nowMs - reqCal) <= 20_000
            if lastHandledCalibrateAt == 0 && ((phoneUpdatedAtMs > 0 && (phoneUpdatedAtMs - reqCal) > 12_000) || (phoneUpdatedAtMs <= 0 && (nowMs - reqCal) > 12_000)) {
                lastHandledCalibrateAt = reqCal
            } else if calFresh {
                lastHandledCalibrateAt = reqCal
                calibrateZeroReference(notifyPhone: true)
            }
        }

        if !hasSeededManualBaseline {
            hasSeededManualBaseline = true
            if !manualAnalysisRecording {
                let staleOnPhoneClock = phoneUpdatedAtMs > 0 && reqStart > 0 && (phoneUpdatedAtMs - reqStart) > 25_000
                let staleWithoutPhoneClock = phoneUpdatedAtMs <= 0 && reqStart > 0 && abs(nowMs - reqStart) > 12_000
                if isWatchOriginatedStart || reqStop >= reqStart || staleOnPhoneClock || staleWithoutPhoneClock {
                    if reqStart > 0 {
                        lastHandledStartAt = reqStart
                        lastConsumedPhoneStartTs = reqStart
                    }
                    if reqStop > 0 {
                        lastHandledStopAt = reqStop
                    }
                    return
                }
            }
        }

        let startFresh = phoneUpdatedAtMs > 0 ? (phoneUpdatedAtMs - reqStart) <= 35_000 : abs(nowMs - reqStart) <= 35_000
        if reqStart > 0 && reqStart != lastHandledStartAt && reqStart != lastConsumedPhoneStartTs && reqStop < reqStart && startFresh {
            lastHandledStartAt = reqStart
            if isWatchOriginatedStart {
                lastConsumedPhoneStartTs = reqStart
            } else if manualAnalysisRecording {
                if !manualStartFromWatch {
                    manualStartPhoneTs = reqStart
                }
            } else {
                let startLag: Int64 = abs(nowMs - reqStart) <= 9_000 ? max(0, nowMs - reqStart) : defaultLagMs
                startManualAnalysis(notifyPhone: false, lagMs: startLag, phoneStartTs: reqStart)
            }
        }

        let stopFresh = manualAnalysisRecording || (phoneUpdatedAtMs > 0 ? (phoneUpdatedAtMs - reqStop) <= 30_000 : abs(nowMs - reqStop) <= 30_000)
        if reqStop > 0 && reqStop != lastHandledStopAt && stopFresh {
            lastHandledStopAt = reqStop
            if reqStart > 0 {
                lastHandledStartAt = reqStart
                if manualAnalysisRecording && !manualStartFromWatch && !isWatchOriginatedStart && manualStartPhoneTs <= 0 {
                    manualStartPhoneTs = reqStart
                }
            }
            let stopLag: Int64 = abs(nowMs - reqStop) <= 9_000 ? max(0, nowMs - reqStop) : defaultLagMs
            if manualAnalysisRecording {
                stopManualAnalysis(notifyPhone: false, lagMs: stopLag, phoneStopTs: reqStop)
            } else if !isWatchOriginatedStart {
                emitLateManualWindowFromPhone(phoneStartTs: reqStart, phoneStopTs: reqStop, stopLagMs: stopLag)
            } else if reqStart > 0 {
                lastConsumedPhoneStartTs = reqStart
            }
        }
    }

    func startManualAnalysis(notifyPhone: Bool = true, lagMs: Int64 = 0, phoneStartTs: Int64 = 0) {
        guard analysisMode else { return }
        if phoneStartTs > 0 && phoneStartTs == lastConsumedPhoneStartTs { return }
        if manualAnalysisRecording {
            if !manualStartFromWatch && phoneStartTs > 0 {
                manualStartPhoneTs = phoneStartTs
            }
            return
        }
        startHeartRateStreamingIfSupported()
        syncShotDetectionMotionSensors()
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let safeLag = (lagMs > 0 && lagMs <= 12_000) ? lagMs : 0
        manualAnalysisRecording = true
        imuQueue.addOperation { [weak self] in
            self?.pendingShotActive = false
        }
        manualStartFromWatch = notifyPhone
        manualAnalysisStartMs = nowMs - safeLag
        manualStartPhoneTs = notifyPhone ? 0 : max(0, phoneStartTs)
        if !notifyPhone && phoneStartTs > 0 {
            lastHandledStartAt = phoneStartTs
        }
        manualAnalysisElapsedSec = Double(safeLag) / 1000.0
        screenIndex = 1 // CounterWatchScreen renders Analysis INICIO/FINAL (tag 0 is CloudCodeWatchScreen!)
        markUserActivity(isWriteAction: true)
        WKInterfaceDevice.current().play(.start)
        manualTimer?.invalidate()
        manualTimer = Timer.scheduledTimer(withTimeInterval: 0.15, repeats: true) { [weak self] _ in
            guard let self = self, self.manualAnalysisRecording else { return }
            let curMs = Int64(Date().timeIntervalSince1970 * 1000)
            let sec = Double(max(0, curMs - self.manualAnalysisStartMs)) / 1000.0
            self.manualAnalysisElapsedSec = sec
            if sec >= 30.0 {
                self.stopManualAnalysis(notifyPhone: true)
            }
        }
        if notifyPhone {
            sendCommandToPhone([
                "type": "ANALYSIS_MANUAL_START",
                "ts": nowMs,
                "source": "watch_manual"
            ])
        }
    }

    func stopManualAnalysis(notifyPhone: Bool = true, lagMs: Int64 = 0, phoneStopTs: Int64 = 0) {
        guard manualAnalysisRecording else { return }
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let safeLag = (lagMs > 0 && lagMs <= 9_000) ? lagMs : 0
        var endMs = nowMs - safeLag
        var startMs = manualAnalysisStartMs
        let consumedPhoneStart = manualStartPhoneTs > 0 ? manualStartPhoneTs : lastHandledStartAt
        var cancelledSubThreshold = false
        if !manualStartFromWatch && manualStartPhoneTs > 0 && phoneStopTs > manualStartPhoneTs {
            let phoneDurMs = phoneStopTs - manualStartPhoneTs
            if phoneDurMs >= 550 && phoneDurMs <= 30_000 {
                startMs = endMs - phoneDurMs
            } else if phoneDurMs > 0 && phoneDurMs < 550 {
                cancelledSubThreshold = true
            }
        }
        if endMs <= startMs + 350 {
            endMs = nowMs
        }
        if consumedPhoneStart > 0 {
            lastConsumedPhoneStartTs = consumedPhoneStart
        }
        if phoneStopTs > 0 {
            lastHandledStopAt = phoneStopTs
        }
        manualAnalysisRecording = false
        manualStartFromWatch = false
        manualAnalysisStartMs = 0
        manualStartPhoneTs = 0
        manualTimer?.invalidate()
        manualTimer = nil
        markUserActivity(isWriteAction: true)
        WKInterfaceDevice.current().play(.stop)
        if cancelledSubThreshold {
            if notifyPhone {
                sendCommandToPhone(["type": "ANALYSIS_MANUAL_STOP", "ts": endMs, "source": "watch_manual"])
            }
            return
        }
        finalizeAnalysisWindow(
            startMs: startMs,
            endMs: endMs,
            notifyPhoneStopFallback: notifyPhone,
            isAutoShot: false
        )
    }

    private func emitLateManualWindowFromPhone(phoneStartTs: Int64, phoneStopTs: Int64, stopLagMs: Int64) {
        guard analysisMode, !manualAnalysisRecording, phoneStartTs > 0, phoneStopTs > phoneStartTs else { return }
        guard phoneStartTs != lastConsumedPhoneStartTs else { return }
        lastConsumedPhoneStartTs = phoneStartTs
        let durationMs = phoneStopTs - phoneStartTs
        guard durationMs >= 550 && durationMs <= 30_000 else { return }
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let safeLag = (stopLagMs > 0 && stopLagMs <= 9_000) ? stopLagMs : 0
        let endMs = nowMs - safeLag
        let startMs = endMs - durationMs
        imuLock.lock()
        let firstT = motionBuf.first?.t ?? Int64.max
        imuLock.unlock()
        guard firstT <= startMs + 1_000 else { return }
        markUserActivity(isWriteAction: true)
        WKInterfaceDevice.current().play(.stop)
        finalizeAnalysisWindow(
            startMs: startMs,
            endMs: endMs,
            notifyPhoneStopFallback: false,
            isAutoShot: false
        )
    }

    private func detectWatchManualReleaseMs(
        samplesMs2: [(t: Int64, ax: Double, ay: Double, az: Double, gx: Double, gy: Double, gz: Double)],
        windowStart: Int64,
        rawEnd: Int64,
        calZeroVec: [Double]?
    ) -> Int64 {
        if samplesMs2.count < 10 {
            return max(windowStart + 500, rawEnd - 120)
        }
        let zNorm = (calZeroVec?.count == 3) ? hypot(hypot(calZeroVec![0], calZeroVec![1]), calZeroVec![2]) : 0.0
        let hasCalZero = zNorm >= 6.0 && zNorm <= 13.5
        let calIsAiming = hasCalZero && (abs(calZeroVec![0]) / zNorm <= 0.55) && (hypot(calZeroVec![1], calZeroVec![2]) >= 6.8)
        let calIsResting = hasCalZero && !calIsAiming

        let minJerk: Double = (bowTypeStr == "Compound") ? 4.2 : ((bowTypeStr == "Recurve") ? 3.1 : 3.6)
        let minLinDev: Double = (bowTypeStr == "Compound") ? 3.6 : ((bowTypeStr == "Recurve") ? 2.7 : 3.1)

        var bestPlatIdx = -1
        var curRunStartIdx = -1
        var bestPlateauScore = -1.0
        var anchorMeanAx = 0.0
        var anchorMeanAy = 0.0
        var anchorMeanAz = 9.80665

        for i in 0..<samplesMs2.count {
            let tEndWin = samplesMs2[i].t
            let tStartWin = tEndWin - 350
            var sumLin = 0.0, sumGyro = 0.0, sumAx = 0.0, sumAy = 0.0, sumAz = 0.0
            var minAy = Double.infinity, maxAy = -Double.infinity
            var minAz = Double.infinity, maxAz = -Double.infinity
            var n = 0
            var j = i
            while j >= 0 && samplesMs2[j].t >= tStartWin {
                let s = samplesMs2[j]
                let mag = sqrt(s.ax * s.ax + s.ay * s.ay + s.az * s.az)
                sumLin += abs(mag - 9.80665)
                sumGyro += sqrt(s.gx * s.gx + s.gy * s.gy + s.gz * s.gz)
                sumAx += s.ax; sumAy += s.ay; sumAz += s.az
                if s.ay < minAy { minAy = s.ay }
                if s.ay > maxAy { maxAy = s.ay }
                if s.az < minAz { minAz = s.az }
                if s.az > maxAz { maxAz = s.az }
                n += 1
                j -= 1
            }
            if n < 4 { continue }
            let meanLin = sumLin / Double(n)
            let meanGyro = sumGyro / Double(n)
            let mAx = sumAx / Double(n), mAy = sumAy / Double(n), mAz = sumAz / Double(n)
            let gNorm = max(4.0, sqrt(mAx * mAx + mAy * mAy + mAz * mAz))
            let postureValid = (abs(mAx) / gNorm <= 0.80) && (hypot(mAy, mAz) >= 5.6)
            let calDist = hasCalZero ? sqrt(pow(mAx - calZeroVec![0], 2) + pow(mAy - calZeroVec![1], 2) + pow(mAz - calZeroVec![2], 2)) : 0.0
            let calMatch = calIsResting ? (calDist >= 1.8) : true
            let calAimBonus = (calIsAiming && calDist <= 3.6) ? 150.0 : 0.0
            let spanOk = (maxAy - minAy <= 2.4) && (maxAz - minAz <= 2.4)

            if postureValid && calMatch && spanOk && meanLin <= 1.25 && meanGyro <= 0.48 {
                if curRunStartIdx < 0 { curRunStartIdx = i }
                let runDurMs = samplesMs2[i].t - samplesMs2[curRunStartIdx].t
                if runDurMs >= 450 && (samplesMs2[i].t - windowStart) >= 650 {
                    let recencyBonus = (Double(samplesMs2[i].t - windowStart) / Double(max(1000, rawEnd - windowStart))) * 350.0
                    let score = Double(runDurMs) + recencyBonus + calAimBonus
                    if score >= bestPlateauScore {
                        bestPlateauScore = score
                        bestPlatIdx = i
                        anchorMeanAx = mAx; anchorMeanAy = mAy; anchorMeanAz = mAz
                    }
                }
            } else {
                curRunStartIdx = -1
            }
        }

        let searchStartMs: Int64 = (bestPlatIdx >= 0)
            ? max(windowStart + 700, samplesMs2[bestPlatIdx].t - 320)
            : (windowStart + 800)

        for i in 3..<samplesMs2.count {
            let s = samplesMs2[i]
            if s.t < searchStartMs || (rawEnd - s.t) > 9000 { continue }
            var maxJerk = 0.0
            var k = 1
            while (i - k) >= 0 && (k <= 3 || (s.t - samplesMs2[i - k].t) <= 85) {
                let prev = samplesMs2[i - k]
                let jump = abs(sqrt(s.ax * s.ax + s.ay * s.ay + s.az * s.az) - sqrt(prev.ax * prev.ax + prev.ay * prev.ay + prev.az * prev.az))
                if jump > maxJerk { maxJerk = jump }
                k += 1
            }
            let magNow = sqrt(s.ax * s.ax + s.ay * s.ay + s.az * s.az)
            let linDev = abs(magNow - 9.80665)
            let gyroNow = sqrt(s.gx * s.gx + s.gy * s.gy + s.gz * s.gz)
            if maxJerk < minJerk || (linDev + gyroNow * 1.1) < minLinDev { continue }

            var preLinSum = 0.0, preGyroSum = 0.0, preAx = 0.0, preAy = 0.0, preAz = 0.0
            var preN = 0
            var pj = i - 1
            while pj >= 0 && samplesMs2[pj].t >= (s.t - 520) {
                if samplesMs2[pj].t <= (s.t - 45) {
                    let ps = samplesMs2[pj]
                    preLinSum += abs(sqrt(ps.ax * ps.ax + ps.ay * ps.ay + ps.az * ps.az) - 9.80665)
                    preGyroSum += sqrt(ps.gx * ps.gx + ps.gy * ps.gy + ps.gz * ps.gz)
                    preAx += ps.ax; preAy += ps.ay; preAz += ps.az
                    preN += 1
                }
                pj -= 1
            }
            if preN < 4 || (preLinSum / Double(preN)) > 1.35 || (preGyroSum / Double(preN)) > 0.55 { continue }
            if bestPlatIdx >= 0 {
                let drift = sqrt(pow(preAx / Double(preN) - anchorMeanAx, 2) + pow(preAy / Double(preN) - anchorMeanAy, 2) + pow(preAz / Double(preN) - anchorMeanAz, 2))
                if drift > 3.1 { continue }
            }

            var onsetIdx = i
            while onsetIdx > 1 && (s.t - samplesMs2[onsetIdx - 1].t) <= 90 {
                let ps = samplesMs2[onsetIdx - 1]
                let prevLin = abs(sqrt(ps.ax * ps.ax + ps.ay * ps.ay + ps.az * ps.az) - 9.80665)
                let prevGy = sqrt(ps.gx * ps.gx + ps.gy * ps.gy + ps.gz * ps.gz)
                if prevLin <= 1.2 && prevGy <= 0.45 { break }
                onsetIdx -= 1
            }
            return samplesMs2[onsetIdx].t
        }

        if bestPlatIdx >= 0 {
            return min(rawEnd - 40, samplesMs2[bestPlatIdx].t)
        }
        return max(windowStart + 500, rawEnd - 120)
    }

    private func finalizeAnalysisWindow(
        startMs: Int64,
        endMs: Int64,
        notifyPhoneStopFallback: Bool,
        isAutoShot: Bool
    ) {
        let gToMs2 = 9.80665
        let calZeroMs2 = Self.normalizeZeroVecToMs2(calibratedZeroVec)
        imuLock.lock()
        let allSnapshot = motionBuf
        imuLock.unlock()

        let rawEnd: Int64 = endMs
        if !isAutoShot && startMs > 0 && (rawEnd - startMs) < 550 {
            if notifyPhoneStopFallback {
                sendCommandToPhone(["type": "ANALYSIS_MANUAL_STOP", "ts": endMs, "source": "watch_manual"])
            }
            return
        }
        var windowStart: Int64 = isAutoShot
            ? (rawEnd - 10_000)
            : max(rawEnd - 30_000, startMs)
        if lastAnalysisReleaseMs > 0
            && (rawEnd - lastAnalysisReleaseMs) > 900
            && (rawEnd - lastAnalysisReleaseMs) < 30_000
            && (lastAnalysisReleaseMs + 450) > windowStart
            && (rawEnd - (lastAnalysisReleaseMs + 450)) >= 650 {
            windowStart = lastAnalysisReleaseMs + 450
        }

        let windowCandidates: [(t: Int64, ax: Double, ay: Double, az: Double, gx: Double, gy: Double, gz: Double)] = allSnapshot
            .filter { $0.t >= windowStart && $0.t <= rawEnd }
            .map { (t: $0.t, ax: $0.ax * gToMs2, ay: $0.ay * gToMs2, az: $0.az * gToMs2, gx: $0.gx, gy: $0.gy, gz: $0.gz) }

        guard windowCandidates.count >= 8 else {
            if notifyPhoneStopFallback {
                sendCommandToPhone(["type": "ANALYSIS_MANUAL_STOP", "ts": endMs, "source": "watch_manual"])
            }
            return
        }

        let releaseMs: Int64 = isAutoShot
            ? rawEnd
            : detectWatchManualReleaseMs(
                samplesMs2: windowCandidates,
                windowStart: windowStart,
                rawEnd: rawEnd,
                calZeroVec: calZeroMs2
            )

        let preSamples = windowCandidates.filter { $0.t >= windowStart && $0.t <= releaseMs - 15 }
        guard preSamples.count >= 8 else {
            if notifyPhoneStopFallback {
                sendCommandToPhone(["type": "ANALYSIS_MANUAL_STOP", "ts": endMs, "source": "watch_manual"])
            }
            return
        }

        let anchorSlice = preSamples.filter { $0.t >= releaseMs - 900 && $0.t <= releaseMs - 100 }
        let refList = anchorSlice.count >= 4 ? anchorSlice : Array(preSamples.suffix(min(8, preSamples.count)))
        var refAx = 0.0, refAy = 0.0, refAz = 0.0
        var refGx = 0.0, refGy = 0.0, refGz = 0.0
        var quietBiasN = 0
        for s in refList {
            refAx += s.ax; refAy += s.ay; refAz += s.az
            let sMag = sqrt(s.ax * s.ax + s.ay * s.ay + s.az * s.az)
            let gMag = sqrt(s.gx * s.gx + s.gy * s.gy + s.gz * s.gz)
            if abs(sMag - gToMs2) <= 0.45 && gMag <= 0.12 {
                refGx += s.gx; refGy += s.gy; refGz += s.gz
                quietBiasN += 1
            }
        }
        refAx /= Double(refList.count)
        refAy /= Double(refList.count)
        refAz /= Double(refList.count)
        let biasGx = quietBiasN >= 3 ? max(-0.045, min(0.045, refGx / Double(quietBiasN))) : 0.0
        let biasGy = quietBiasN >= 3 ? max(-0.045, min(0.045, refGy / Double(quietBiasN))) : 0.0
        let biasGz = quietBiasN >= 3 ? max(-0.045, min(0.045, refGz / Double(quietBiasN))) : 0.0
        let anchorGravAx = refAx, anchorGravAy = refAy, anchorGravAz = refAz

        var hasRestingCalZero = false
        if let cz = calZeroMs2, cz.count == 3 {
            let dAnchor = sqrt(pow(anchorGravAx - cz[0], 2) + pow(anchorGravAy - cz[1], 2) + pow(anchorGravAz - cz[2], 2))
            if dAnchor <= 2.2 {
                refAx = 0.85 * refAx + 0.15 * cz[0]
                refAy = 0.85 * refAy + 0.15 * cz[1]
                refAz = 0.85 * refAz + 0.15 * cz[2]
            } else if dAnchor >= 3.2 {
                hasRestingCalZero = true
            }
        }

        let refNorm = max(4.0, sqrt(refAx * refAx + refAy * refAy + refAz * refAz))
        let wristSign = (bowWristStr == "RIGHT") ? -1.0 : 1.0
        let ux = refAx / refNorm, uy = refAy / refNorm, uz = refAz / refNorm
        let rawLy = -wristSign * uz, rawLz = wristSign * uy
        let lNorm = max(0.25, hypot(rawLy, rawLz))
        let ly = rawLy / lNorm, lz = rawLz / lNorm
        let refElevRad = asin(max(-0.98, min(0.98, wristSign * ux)))
        let faceRadiusCm: Double = (distanceM <= 20) ? 20.0 : ((distanceM <= 26) ? 30.0 : ((distanceM <= 36) ? 40.0 : ((distanceM <= 55 && bowTypeStr == "Compound") ? 40.0 : 61.0)))
        let distCm = max(1000.0, Double(distanceM) * 100.0)
        let hasRealGyro = preSamples.contains { abs($0.gx) > 1e-4 || abs($0.gy) > 1e-4 || abs($0.gz) > 1e-4 }
        let trackGain = 0.28

        let n = preSamples.count
        var dtArr = [Double](repeating: 0.01, count: n)
        var sAxArr = [Double](repeating: 0.0, count: n)
        var sAyArr = [Double](repeating: 0.0, count: n)
        var sAzArr = [Double](repeating: 0.0, count: n)
        var calGxArr = [Double](repeating: 0.0, count: n)
        var calGyArr = [Double](repeating: 0.0, count: n)
        var calGzArr = [Double](repeating: 0.0, count: n)
        var yawArr = [Double](repeating: 0.0, count: n)
        var pitchArr = [Double](repeating: 0.0, count: n)
        var energyArr = [Double](repeating: 0.0, count: n)
        var gyroMagArr = [Double](repeating: 0.0, count: n)
        var gdArr = [Double](repeating: 0.0, count: n)

        var sAx = preSamples[0].ax, sAy = preSamples[0].ay, sAz = preSamples[0].az
        let initNorm = max(4.0, sqrt(sAx * sAx + sAy * sAy + sAz * sAz))
        var gYaw = 0.0
        var gPitch = -(asin(max(-0.98, min(0.98, (wristSign * sAx) / initNorm))) - refElevRad) * trackGain
        let defaultDt = n > 1 ? max(0.002, min(0.12, Double(preSamples[1].t - preSamples[0].t) / 1000.0)) : 0.01

        for i in 0..<n {
            let cur = preSamples[i]
            let dt = i > 0 ? max(0.002, min(0.12, Double(cur.t - preSamples[i - 1].t) / 1000.0)) : defaultDt
            dtArr[i] = dt
            let dtRatio = dt / 0.02
            let curMag = sqrt(cur.ax * cur.ax + cur.ay * cur.ay + cur.az * cur.az)
            let baseAlphaG = abs(curMag - gToMs2) > 0.55 ? 0.05 : 0.24
            let alphaG = 1.0 - pow(1.0 - baseAlphaG, dtRatio)
            sAx = (1.0 - alphaG) * sAx + alphaG * cur.ax
            sAy = (1.0 - alphaG) * sAy + alphaG * cur.ay
            sAz = (1.0 - alphaG) * sAz + alphaG * cur.az
            sAxArr[i] = sAx; sAyArr[i] = sAy; sAzArr[i] = sAz
            let sNorm = max(4.0, sqrt(sAx * sAx + sAy * sAy + sAz * sAz))
            let accPitchDown = -(asin(max(-0.98, min(0.98, (wristSign * sAx) / sNorm))) - refElevRad) * trackGain

            let cGx = cur.gx - biasGx, cGy = cur.gy - biasGy, cGz = cur.gz - biasGz
            calGxArr[i] = cGx; calGyArr[i] = cGy; calGzArr[i] = cGz
            if hasRealGyro {
                let shockScale = abs(curMag - gToMs2) > 0.55 ? 0.08 : 1.0
                let omegaRight = -(cGx * ux + cGy * uy + cGz * uz) * shockScale
                let omegaDown = -(cGy * ly + cGz * lz) * shockScale
                if i > 0 {
                    let alphaPitchAcc = 1.0 - pow(0.84, dtRatio)
                    gYaw = gYaw + omegaRight * dt * trackGain
                    gPitch = (1.0 - alphaPitchAcc) * (gPitch + omegaDown * dt * trackGain) + alphaPitchAcc * accPitchDown
                } else {
                    gPitch = accPitchDown
                }
            } else {
                gYaw = (((sAy - refAy) * ly + (sAz - refAz) * lz) / refNorm) * 0.35
                gPitch = accPitchDown
            }
            yawArr[i] = gYaw
            pitchArr[i] = gPitch
            let linDelta = sqrt(pow(cur.ax - sAx, 2) + pow(cur.ay - sAy, 2) + pow(cur.az - sAz, 2))
            let gMag = sqrt(cGx * cGx + cGy * cGy + cGz * cGz)
            gyroMagArr[i] = gMag
            energyArr[i] = linDelta + gMag * 1.6
            gdArr[i] = sqrt(pow(sAx - anchorGravAx, 2) + pow(sAy - anchorGravAy, 2) + pow(sAz - anchorGravAz, 2))
        }

        // Zero-center final 1.2s pre-release aiming centroid
        var meanYaw = 0.0, meanPitch = 0.0, centerN = 0
        for i in 0..<n where preSamples[i].t >= releaseMs - 1200 {
            meanYaw += yawArr[i]; meanPitch += pitchArr[i]; centerN += 1
        }
        if centerN < 3 {
            meanYaw = 0.0; meanPitch = 0.0; centerN = 0
            for i in max(0, n - 5)..<n {
                meanYaw += yawArr[i]; meanPitch += pitchArr[i]; centerN += 1
            }
        }
        meanYaw /= Double(max(1, centerN))
        meanPitch /= Double(max(1, centerN))

        var dxCmArr = [Double](repeating: 0.0, count: n)
        var dyCmArr = [Double](repeating: 0.0, count: n)
        var nxArr = [Double](repeating: 0.0, count: n)
        var nyArr = [Double](repeating: 0.0, count: n)
        for i in 0..<n {
            let xCm = tan(yawArr[i] - meanYaw) * distCm
            let yCm = tan(pitchArr[i] - meanPitch) * distCm
            dxCmArr[i] = xCm; dyCmArr[i] = yCm
            nxArr[i] = max(-1.08, min(1.08, xCm / faceRadiusCm))
            nyArr[i] = max(-1.08, min(1.08, yCm / faceRadiusCm))
        }

        // Adaptive pre-release anchor baseline [releaseMs - 850ms .. releaseMs - 100ms]
        var baseGd = 0.0, baseGy = 0.0, baseEn = 0.0, baseRad = 0.0, baseN = 0
        for i in 0..<n where preSamples[i].t >= releaseMs - 850 && preSamples[i].t <= releaseMs - 100 {
            baseGd += gdArr[i]; baseGy += gyroMagArr[i]; baseEn += energyArr[i]
            baseRad += hypot(dxCmArr[i], dyCmArr[i])
            baseN += 1
        }
        if baseN < 4 {
            baseGd = 0.0; baseGy = 0.0; baseEn = 0.0; baseRad = 0.0; baseN = 0
            for i in max(0, n - 6)..<n {
                baseGd += gdArr[i]; baseGy += gyroMagArr[i]; baseEn += energyArr[i]
                baseRad += hypot(dxCmArr[i], dyCmArr[i])
                baseN += 1
            }
        }
        let scScale = max(0.55, min(1.45, syncedSettleScale))
        let anchorMeanGd = baseGd / Double(max(1, baseN))
        let anchorMeanGy = baseGy / Double(max(1, baseN))
        let anchorMeanEn = baseEn / Double(max(1, baseN))
        let anchorMeanRad = baseRad / Double(max(1, baseN))

        let settleRadiusCm = max(faceRadiusCm * 0.16, min(faceRadiusCm * 0.36, max(faceRadiusCm * 0.21, anchorMeanRad * 2.05 + faceRadiusCm * 0.06) * scScale))
        let gdLimit = max(0.36, min(1.12, max(0.40, anchorMeanGd * 2.25 + 0.21) * scScale))
        let gyLimit = max(0.078, min(0.20, max(0.084, anchorMeanGy * 2.28 + 0.044) * scScale))
        let enLimit = max(0.62, min(1.44, max(0.70, anchorMeanEn * 2.28 + 0.31) * scScale))
        let netDispLimitRad = max(0.015, min(0.032, max(0.0175, anchorMeanGy * 0.62 + 0.0098) * scScale))
        let gravDriftLimit = max(0.27, min(0.74, max(0.31, anchorMeanGd * 1.78 + 0.19) * scScale))
        let monotonicDriftLimitCm = max(settleRadiusCm * 0.90, faceRadiusCm * 0.21 * scScale)

        var outOfAimMask = [Bool](repeating: false, count: n)
        for i in 0..<n {
            let winStartT = preSamples[i].t - 350
            var sumRad = 0.0, sumEn = 0.0, sumGy = 0.0, sumGd = 0.0
            var sumGxDt = 0.0, sumGyDt = 0.0, sumGzDt = 0.0, pathLen350Cm = 0.0
            var oldestIdx = i
            var wN = 0
            var j = i
            while j >= 0 && preSamples[j].t >= winStartT {
                sumRad += hypot(dxCmArr[j], dyCmArr[j])
                sumEn += energyArr[j]
                sumGy += gyroMagArr[j]
                sumGd += gdArr[j]
                sumGxDt += calGxArr[j] * dtArr[j]
                sumGyDt += calGyArr[j] * dtArr[j]
                sumGzDt += calGzArr[j] * dtArr[j]
                if j < i {
                    pathLen350Cm += hypot(dxCmArr[j + 1] - dxCmArr[j], dyCmArr[j + 1] - dyCmArr[j])
                }
                oldestIdx = j
                wN += 1
                j -= 1
            }
            let denom = Double(max(1, wN))
            let meanRad = sumRad / denom, meanEn = sumEn / denom, meanGy = sumGy / denom, meanGd = sumGd / denom
            let netDisp = sqrt(sumGxDt * sumGxDt + sumGyDt * sumGyDt + sumGzDt * sumGzDt)
            let gravDrift350 = sqrt(pow(sAxArr[i] - sAxArr[oldestIdx], 2) + pow(sAyArr[i] - sAyArr[oldestIdx], 2) + pow(sAzArr[i] - sAzArr[oldestIdx], 2))
            let netDrift350Cm = hypot(dxCmArr[i] - dxCmArr[oldestIdx], dyCmArr[i] - dyCmArr[oldestIdx])
            let oldestRadCm = hypot(dxCmArr[oldestIdx], dyCmArr[oldestIdx])
            let directness350 = pathLen350Cm > 0.2 ? (netDrift350Cm / pathLen350Cm) : 0.0
            let isMonotonicApproach = oldestRadCm > settleRadiusCm * 0.85 && netDrift350Cm > monotonicDriftLimitCm && directness350 >= 0.82
            outOfAimMask[i] = meanRad > settleRadiusCm || meanGd > gdLimit || meanGy > gyLimit || meanEn > enLimit || netDisp > netDispLimitRad || gravDrift350 > gravDriftLimit || isMonotonicApproach
        }

        // Disjoint 650ms Two-Window Hysteresis + Rate-Invariant exactSettle (180ms back / >=40ms ahead)
        var scanStartIdx = n - 1
        while scanStartIdx > 4 && (releaseMs - preSamples[scanStartIdx].t) < 80 {
            scanStartIdx -= 1
        }
        var settleIdx = max(0, min(scanStartIdx, n - 4))
        for i in stride(from: scanStartIdx, through: 0, by: -1) {
            if outOfAimMask[i] {
                var priorIdx = -1
                if i > 0 {
                    for p in stride(from: i - 1, through: 0, by: -1) {
                        if (preSamples[i].t - preSamples[p].t) >= 650 {
                            priorIdx = p
                            break
                        }
                    }
                }
                let sustainedDeparture = (priorIdx < 0) || outOfAimMask[priorIdx]
                if !sustainedDeparture {
                    settleIdx = i
                    continue
                }
                var exactSettle = min(n - 3, i + 1)
                var searchFrom = i
                while searchFrom > 0 && (preSamples[i].t - preSamples[searchFrom - 1].t) <= 180 {
                    searchFrom -= 1
                }
                if searchFrom < n - 2 {
                    for m in searchFrom..<(n - 2) {
                        var mAhead = min(n - 2, m + 1)
                        while mAhead < n - 2 && (preSamples[mAhead].t - preSamples[m].t) < 40 {
                            mAhead += 1
                        }
                        let rM = hypot(dxCmArr[m], dyCmArr[m])
                        let rAhead = hypot(dxCmArr[mAhead], dyCmArr[mAhead])
                        if rM <= settleRadiusCm && gdArr[m] <= gdLimit && gyroMagArr[m] <= gyLimit
                            && rAhead <= settleRadiusCm && gdArr[mAhead] <= gdLimit && gyroMagArr[mAhead] <= gyLimit {
                            exactSettle = m
                            break
                        }
                    }
                }
                settleIdx = max(1, exactSettle)
                break
            }
            settleIdx = max(1, i)
        }
        settleIdx = max(1, min(n - 2, settleIdx))

        // 320ms Sliding Preparatory Onset Detection (10s manual vs 5s auto)
        let maxPrepLookbackMs: Int64 = isAutoShot ? 5_000 : 10_000
        var earliestFloorIdx = 0
        for i in 0..<settleIdx {
            if (preSamples[settleIdx].t - preSamples[i].t) <= maxPrepLookbackMs {
                earliestFloorIdx = i
                break
            }
        }
        var prepStartIdx = max(0, min(earliestFloorIdx, settleIdx - 1))
        var sawActiveRaiseSweep = false
        if settleIdx - 1 >= earliestFloorIdx {
            for i in stride(from: settleIdx - 1, through: earliestFloorIdx, by: -1) {
                let winStartT = preSamples[i].t - 320
                var sumEn = 0.0, sumGy = 0.0
                var oldestIdx = i, wN = 0
                var j = i
                while j >= 0 && preSamples[j].t >= winStartT {
                    sumEn += energyArr[j]
                    sumGy += gyroMagArr[j]
                    oldestIdx = j
                    wN += 1
                    j -= 1
                }
                let meanEn = sumEn / Double(max(1, wN))
                let meanGy = sumGy / Double(max(1, wN))
                let dtSpanSec = max(0.05, Double(preSamples[i].t - preSamples[oldestIdx].t) / 1000.0)
                let sweepCmPerSec = hypot(dxCmArr[i] - dxCmArr[oldestIdx], dyCmArr[i] - dyCmArr[oldestIdx]) / dtSpanSec
                let gravShift = sqrt(pow(sAxArr[i] - sAxArr[oldestIdx], 2) + pow(sAyArr[i] - sAyArr[oldestIdx], 2) + pow(sAzArr[i] - sAzArr[oldestIdx], 2))
                let returnedToRestingCal = hasRestingCalZero && (calZeroMs2 != nil) && (sqrt(pow(sAxArr[i] - calZeroMs2![0], 2) + pow(sAyArr[i] - calZeroMs2![1], 2) + pow(sAzArr[i] - calZeroMs2![2], 2)) <= 1.65)
                let armLoweredFromSetUp = gdArr[i] >= 2.25

                if meanGy >= 0.14 || meanEn >= 0.35 || sweepCmPerSec >= 9.0 || gravShift >= 0.55 {
                    sawActiveRaiseSweep = true
                } else if sawActiveRaiseSweep
                    && (preSamples[settleIdx].t - preSamples[i].t) >= 450
                    && ((armLoweredFromSetUp && meanGy < 0.10 && meanEn < 0.24 && sweepCmPerSec < 5.5 && gravShift < 0.30)
                        || (returnedToRestingCal && meanGy < 0.14 && gravShift < 0.40)) {
                    prepStartIdx = min(settleIdx - 1, i + 1)
                    break
                }
                prepStartIdx = i
            }
        }

        let maxPrepCap = isAutoShot ? 6.5 : 10.0
        let maxAimCap = isAutoShot ? 14.0 : 24.0
        let prepSec = max(0.4, min(maxPrepCap, Double(preSamples[settleIdx].t - preSamples[prepStartIdx].t) / 1000.0))
        let aimSec = max(0.5, min(maxAimCap, Double(releaseMs - preSamples[settleIdx].t) / 1000.0))

        // Time-weighted zero-centered RMS Sway across Aiming + Critical 1.5s Hold MOA
        var meanAimNx = 0.0
        var meanAimNy = 0.0
        var aimWeightSum = 0.0
        for i in settleIdx..<n {
            let w = max(0.002, dtArr[i])
            meanAimNx += nxArr[i] * w
            meanAimNy += nyArr[i] * w
            aimWeightSum += w
        }
        if aimWeightSum > 1e-6 {
            meanAimNx /= aimWeightSum
            meanAimNy /= aimWeightSum
        }
        var sumSq = 0.0
        for i in settleIdx..<n {
            let w = max(0.002, dtArr[i])
            let cxCm = (nxArr[i] - meanAimNx) * faceRadiusCm
            let cyCm = (nyArr[i] - meanAimNy) * faceRadiusCm
            sumSq += (cxCm * cxCm + cyCm * cyCm) * w
        }
        let rmsSwayCm = aimWeightSum > 1e-6 ? sqrt(sumSq / aimWeightSum) : 1.5
        let swayCm = max(0.3, min(faceRadiusCm, rmsSwayCm))
        let stabPct = max(38, min(99, Int(round(100.0 - (rmsSwayCm / faceRadiusCm) * 82.0))))

        var critFrom = settleIdx
        for i in stride(from: n - 1, through: settleIdx, by: -1) {
            if (releaseMs - preSamples[i].t) <= 1500 {
                critFrom = i
            }
        }
        var critMx = 0.0, critMy = 0.0, critWeightSum = 0.0
        for i in critFrom..<n {
            let w = max(0.002, dtArr[i])
            critMx += nxArr[i] * w
            critMy += nyArr[i] * w
            critWeightSum += w
        }
        if critWeightSum > 1e-6 {
            critMx /= critWeightSum
            critMy /= critWeightSum
        }
        var critSqCm = 0.0
        for i in critFrom..<n {
            let w = max(0.002, dtArr[i])
            let rxC = (nxArr[i] - critMx) * faceRadiusCm
            let ryC = (nyArr[i] - critMy) * faceRadiusCm
            critSqCm += (rxC * rxC + ryC * ryC) * w
        }
        let critRmsCm = critWeightSum > 1e-6 ? sqrt(critSqCm / critWeightSum) : rmsSwayCm
        let holdMoa = max(0.4, min(60.0, atan2(critRmsCm, distCm) * 3437.7468))

        // Post-release [releaseMs + 80ms .. releaseMs + 340ms] Follow-Through bow-arm stability
        let postFollow = allSnapshot.filter { $0.t >= releaseMs + 80 && $0.t <= releaseMs + 340 }
        var ftPct = 92
        if postFollow.count >= 2 {
            let fAx = (postFollow.reduce(0.0) { $0 + $1.ax } / Double(postFollow.count)) * gToMs2
            let fAy = (postFollow.reduce(0.0) { $0 + $1.ay } / Double(postFollow.count)) * gToMs2
            let fAz = (postFollow.reduce(0.0) { $0 + $1.az } / Double(postFollow.count)) * gToMs2
            let fDriftMps2 = sqrt(pow(fAx - anchorGravAx, 2) + pow(fAy - anchorGravAy, 2) + pow(fAz - anchorGravAz, 2))
            ftPct = max(42, min(99, Int(round(100.0 - max(0.0, fDriftMps2 - 0.85) * 9.5))))
        }

        // Exact 500ms Release Jump (max disp) & [releaseMs - 650 .. -280] Pre-Break anticipation
        var halfStart = n - 1
        for i in 0..<n where preSamples[i].t >= releaseMs - 500 {
            halfStart = i
            break
        }
        var maxHalfDisp = 0.6
        if (n - halfStart) >= 2 {
            maxHalfDisp = 0.0
            for i in halfStart..<n {
                let d = hypot(dxCmArr[i] - dxCmArr[halfStart], dyCmArr[i] - dyCmArr[halfStart])
                if d > maxHalfDisp { maxHalfDisp = d }
            }
        }
        let relJumpCm = max(0.2, min(faceRadiusCm * 0.6, maxHalfDisp))

        let pbSlice = (0..<n).filter { preSamples[$0].t >= releaseMs - 650 && preSamples[$0].t <= releaseMs - 280 }
        var pbRefX = meanAimNx * faceRadiusCm
        var pbRefY = meanAimNy * faceRadiusCm
        if pbSlice.count >= 2 {
            pbRefX = pbSlice.reduce(0.0) { $0 + dxCmArr[$1] } / Double(pbSlice.count)
            pbRefY = pbSlice.reduce(0.0) { $0 + dyCmArr[$1] } / Double(pbSlice.count)
        }
        var maxPreBreak = 0.3
        for i in 0..<n where preSamples[i].t > releaseMs - 280 {
            let d = hypot(dxCmArr[i] - pbRefX, dyCmArr[i] - pbRefY)
            if d > maxPreBreak { maxPreBreak = d }
        }
        let preBreakCm = max(0.2, min(faceRadiusCm * 0.6, maxPreBreak))
        let rdCode = (preBreakCm > faceRadiusCm * 0.16) ? "A" : ((ftPct < 72) ? "D" : "C")

        let pCount = min(10, max(2, settleIdx - prepStartIdx + 1))
        var pPts: [[Double]] = []
        for j in 0..<pCount {
            let idx = min(n - 1, prepStartIdx + (j * max(1, settleIdx - prepStartIdx)) / max(1, pCount - 1))
            pPts.append([
                (nxArr[idx] * 1000.0).rounded() / 1000.0,
                (nyArr[idx] * 1000.0).rounded() / 1000.0
            ])
        }
        let aCount = min(22, max(2, n - settleIdx))
        var aPts: [[Double]] = []
        for j in 0..<aCount {
            let idx = min(n - 1, settleIdx + (j * (n - 1 - settleIdx)) / max(1, aCount - 1))
            aPts.append([
                (nxArr[idx] * 1000.0).rounded() / 1000.0,
                (nyArr[idx] * 1000.0).rounded() / 1000.0
            ])
        }

        let estHz: Int = n > 1
            ? max(10, min(200, Int(round(Double(n - 1) * 1000.0 / Double(max(40, preSamples[n - 1].t - preSamples[0].t))))))
            : 100

        lastAnalysisReleaseMs = releaseMs
        arrowCount += 1
        lastAnalysisStabPct = stabPct
        let shotTsMs = releaseMs
        var compact: [String: Any] = [
            "v": 1,
            "id": "SHOT-\(shotTsMs)-\(arrowCount)",
            "n": arrowCount,
            "ts": shotTsMs,
            "d": distanceM,
            "bowType": bowTypeStr,
            "prepSec": (prepSec * 10.0).rounded() / 10.0,
            "aimSec": (aimSec * 10.0).rounded() / 10.0,
            "stab": stabPct,
            "swayCm": (swayCm * 10.0).rounded() / 10.0,
            "moa": (holdMoa * 10.0).rounded() / 10.0,
            "relCm": (relJumpCm * 10.0).rounded() / 10.0,
            "brk": (preBreakCm * 10.0).rounded() / 10.0,
            "ft": ftPct,
            "rd": rdCode,
            "src": "WATCHOS",
            "sen": hasRealGyro ? "6AXIS" : "ACCEL",
            "hz": estHz,
            "sc": n,
            "p": pPts,
            "a": aPts,
            "r": aPts.last ?? [0.0, 0.0]
        ]
        if heartRateBpm >= 30 && heartRateBpm <= 245 {
            compact["bpm"] = heartRateBpm
        }

        var finalJsonStr: String? = nil
        if let jsonData = try? JSONSerialization.data(withJSONObject: compact),
           let str = String(data: jsonData, encoding: .utf8) {
            if str.count <= 3400 {
                finalJsonStr = str
            } else {
                compact["p"] = Array(pPts.prefix(6))
                compact["a"] = Array(aPts.prefix(12))
                if let slimData = try? JSONSerialization.data(withJSONObject: compact),
                   let slimStr = String(data: slimData, encoding: .utf8),
                   slimStr.count <= 3450 {
                    finalJsonStr = slimStr
                } else {
                    compact["p"] = [[Double]]()
                    compact["a"] = [[Double]]()
                    if let minData = try? JSONSerialization.data(withJSONObject: compact),
                       let minStr = String(data: minData, encoding: .utf8),
                       minStr.count <= 3450 {
                        finalJsonStr = minStr
                    }
                }
            }
        }

        if let jsonStr = finalJsonStr {
            var cmd: [String: Any] = [
                "type": "ANALYSIS_SHOT",
                "source": "WATCHOS",
                "analysisShotJson": jsonStr,
                "value": jsonStr
            ]
            if heartRateBpm >= 30 && heartRateBpm <= 245 {
                cmd["heartRateBpm"] = heartRateBpm
            }
            sendCommandToPhone(cmd)
        }
    }

    func toggleManualAnalysisFromHardware() {
        if manualAnalysisRecording {
            stopManualAnalysis(notifyPhone: true)
        } else {
            startManualAnalysis(notifyPhone: true)
        }
    }

    func handleHardwarePrimaryAction() {
        if analysisMode {
            toggleManualAnalysisFromHardware()
        } else {
            incrementArrow(delta: 1, source: "watch_hardware")
        }
    }

    func incrementArrow(delta: Int, source: String = "watch_manual") {
        if delta > 0 && workoutSession == nil {
            startHeartRateStreamingIfSupported()
        }
        markUserActivity(isWriteAction: true)
        arrowCount = max(0, arrowCount + delta)
        WKInterfaceDevice.current().play(delta > 0 ? .directionUp : .directionDown)
        let evt = delta > 0 ? "INCREMENT_ARROW" : "DECREMENT_ARROW"
        sendCommandToPhone([
            "type": evt,
            "delta": delta,
            "source": source,
            "totalScore": totalScore
        ])
    }

    func recordScore(_ label: String) {
        if workoutSession == nil {
            startHeartRateStreamingIfSupported()
        }
        markUserActivity(isWriteAction: true)
        scorepadHintText = ""
        if currentEndArrows.count >= arrowsPerEnd {
            if currentEnd < endsCount {
                currentEnd += 1
                currentEndArrows.removeAll()
            } else {
                scorepadHintText = tr("RONDA COMPLETA", "ROUND COMPLETE")
                WKInterfaceDevice.current().play(.notification)
                return
            }
        }
        currentEndArrows.append(label)
        let pts = (label == "X" || label == "10") ? 10 : (label == "M" ? 0 : (Int(label) ?? 0))
        totalScore += pts
        arrowCount += 1
        WKInterfaceDevice.current().play(.click)
        sendCommandToPhone([
            "type": "SCORE_INPUT",
            "payload": ["value": label, "totalScore": totalScore],
            "value": label,
            "totalScore": totalScore
        ])
    }

    func undoLastScore() {
        guard !currentEndArrows.isEmpty else {
            markUserActivity(isWriteAction: false)
            return
        }
        markUserActivity(isWriteAction: true)
        scorepadHintText = ""
        let removed = currentEndArrows.removeLast()
        let pts = (removed == "X" || removed == "10") ? 10 : (removed == "M" ? 0 : (Int(removed) ?? 0))
        totalScore = max(0, totalScore - pts)
        arrowCount = max(0, arrowCount - 1)
        WKInterfaceDevice.current().play(.click)
        sendCommandToPhone(["type": "UNDO_ARROW", "totalScore": totalScore])
    }

    func advanceToNextEnd() {
        // Guard incomplete ends so watch never wipes currentEndArrows while ScoringView rejects NEXT_END (AUD-WATCH-07)
        guard currentEndArrows.count >= arrowsPerEnd else {
            markUserActivity(isWriteAction: false)
            scorepadHintText = tr("COMPLETA \(arrowsPerEnd) FLECHAS", "COMPLETE \(arrowsPerEnd) ARROWS")
            WKInterfaceDevice.current().play(.failure)
            return
        }
        guard currentEnd < endsCount else {
            scorepadHintText = tr("ÚLTIMA TANDA", "FINAL END")
            WKInterfaceDevice.current().play(.notification)
            return
        }
        markUserActivity(isWriteAction: true)
        scorepadHintText = ""
        currentEndArrows.removeAll()
        currentEnd += 1
        WKInterfaceDevice.current().play(.success)
        sendCommandToPhone(["type": "NEXT_END"])
    }

    func syncTelemetryManual() {
        markUserActivity(isWriteAction: true)
        WKInterfaceDevice.current().play(.click)
        maybeSyncTelemetryToPhone(force: true)
        if !cloudSessionToken.isEmpty {
            pollFirestoreCloud()
            processPendingCloudCmdQueue()
        } else if hasPairingCode {
            pairingTerminalError = false
            claimPairingTokenIfNeeded()
        }
    }

    func requestFinishSession() {
        markUserActivity(isWriteAction: false)
        let isLinkedAnywhere = isPhoneConnected || !cloudSessionToken.isEmpty
        if !isLinkedAnywhere && (arrowCount > 0 || totalScore > 0 || stepsCount > 0) {
            WKInterfaceDevice.current().play(.notification)
            showUnlinkedSaveWarning = true
            return
        }
        WKInterfaceDevice.current().play(.click)
        showFinishConfirmation = true
    }

    func confirmFinishSession() {
        showFinishConfirmation = false
        showUnlinkedSaveWarning = false
        markUserActivity(isWriteAction: true)
        WKInterfaceDevice.current().play(.success)

        // 1. Enqueue final biometrics snapshot + FINISH_SESSION_FROM_WATCH BEFORE resetting UI counters!
        maybeSyncTelemetryToPhone(force: true)
        sendCommandToPhone(["type": "FINISH_SESSION_FROM_WATCH"])

        // 2. End HealthKit workout & optical HR LED cleanly
        stopHeartRateStreaming()

        // 3. Reset local UI counters after payload snapshot is safely persisted in FIFO queue
        resetSessionCounters(newSessionId: "")
        screenIndex = 0
    }

    func discardLocalUnlinkedSession() {
        showUnlinkedSaveWarning = false
        stopHeartRateStreaming()
        resetSessionCounters(newSessionId: "")
        screenIndex = 0
    }

    // MARK: - Outbound Phone Transport (`WCSession` + Serial Cloud FIFO)

    func sendCommandToPhone(_ payload: [String: Any]) {
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let seq = nextCmdSequence()
        let sharedCmdId = "wos-\(nowMs)-\(seq)"

        if let evtType = payload["type"] as? String {
            let extra = (payload["analysisShotJson"] as? String)
                ?? (payload["value"] as? String)
                ?? (payload["source"] as? String)
            let deltaVal = payload["delta"] as? Int
            let zeroVec = payload["zeroGravityVec"] as? [Double]
            enqueueCloudWatchCommand(
                eventType: evtType,
                extraValue: extra,
                explicitDelta: deltaVal,
                explicitZeroVec: zeroVec,
                explicitCmdId: sharedCmdId,
                explicitCmdSeq: seq,
                explicitNowMs: nowMs
            )
        }

        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        guard session.activationState == .activated else {
            session.activate()
            return
        }

        var enriched = payload
        enriched["_cmdId"] = sharedCmdId
        enriched["cmdId"] = sharedCmdId
        enriched["_cmdSeq"] = seq
        enriched["_ts"] = nowMs
        enriched["watchDeviceId"] = watchDeviceId
        enriched["watchSource"] = "WATCHOS"

        if session.isReachable {
            session.sendMessage(enriched, replyHandler: { [weak self] reply in
                DispatchQueue.main.async {
                    self?.isPhoneConnected = true
                    if !reply.isEmpty {
                        self?.handleIncomingPhoneContext(reply)
                    }
                }
            }, errorHandler: { [weak self] _ in
                DispatchQueue.main.async {
                    self?.isPhoneConnected = session.isReachable
                }
                if session.activationState == .activated {
                    session.transferUserInfo(enriched)
                }
            })
        } else {
            session.transferUserInfo(enriched)
        }
    }

    // MARK: - WCSessionDelegate

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        DispatchQueue.main.async {
            self.isPhoneConnected = (activationState == .activated && session.isReachable)
        }
        if activationState == .activated {
            let ctx = session.receivedApplicationContext
            if !ctx.isEmpty {
                handleIncomingPhoneContext(ctx)
            }
            if session.isReachable {
                let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
                session.sendMessage([
                    "type": "REQUEST_STATE",
                    "watchDeviceId": watchDeviceId,
                    "watchSource": "WATCHOS",
                    "_ts": nowMs
                ], replyHandler: { [weak self] reply in
                    self?.handleIncomingPhoneContext(reply)
                }, errorHandler: nil)
            }
        }
    }

    func sessionReachabilityDidChange(_ session: WCSession) {
        DispatchQueue.main.async {
            self.isPhoneConnected = (session.activationState == .activated && session.isReachable)
        }
        if session.activationState == .activated && session.isReachable {
            let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
            session.sendMessage([
                "type": "REQUEST_STATE",
                "watchDeviceId": watchDeviceId,
                "watchSource": "WATCHOS",
                "_ts": nowMs
            ], replyHandler: { [weak self] reply in
                self?.handleIncomingPhoneContext(reply)
            }, errorHandler: nil)
        }
    }

    func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        handleIncomingPhoneContext(applicationContext)
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        handleIncomingPhoneContext(message)
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
        handleIncomingPhoneContext(message)
        var reply: [String: Any] = [
            "type": "PONG",
            "watchDeviceId": watchDeviceId,
            "watchSource": "WATCHOS",
            "stepsCount": stepsCount,
            "distanceWalkedM": walkedMetersInt,
            "_ts": Int64(Date().timeIntervalSince1970 * 1000)
        ]
        if heartRateBpm >= 30 && heartRateBpm <= 245 {
            reply["heartRateBpm"] = heartRateBpm
            reply["bpm"] = heartRateBpm
        }
        if avgHeartRateBpm >= 30 && avgHeartRateBpm <= 245 {
            reply["avgHeartRateBpm"] = avgHeartRateBpm
        }
        if maxHeartRateBpm >= 30 && maxHeartRateBpm <= 245 {
            reply["maxHeartRateBpm"] = maxHeartRateBpm
        }
        replyHandler(reply)
    }

    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        handleIncomingPhoneContext(userInfo)
    }

    private func adoptPhoneCloudTokensIfValid(from dict: [String: Any], inner: [String: Any]?) {
        let tokenCandidate = (dict["sessionToken"] as? String) ?? (inner?["sessionToken"] as? String) ?? ""
        let codeCandidate = (dict["pairingCode"] as? String) ?? (inner?["pairingCode"] as? String) ?? ""
        let wasUnlinked = cloudSessionToken.isEmpty

        var tokenUpdated = false
        if Self.isValidPairingCode(codeCandidate) && codeCandidate != pairingCode {
            pairingCode = codeCandidate
            hasPairingCode = true
            parsePairingDigits(codeCandidate)
            UserDefaults.standard.set(codeCandidate, forKey: pairingCodePrefsKey)
        }
        if Self.isValidSessionToken(tokenCandidate) {
            pairingTerminalError = false
            if tokenCandidate != cloudSessionToken {
                saveCloudSessionToken(tokenCandidate)
                linkRequestPublished = false
                userEditedPairingCode = false
                isCloudSynced = true
                cloudStatusMessage = ""
                tokenUpdated = true
            }
        }
        if tokenUpdated {
            if wasUnlinked && screenIndex == 0 && !isEditingCode {
                screenIndex = 1
            }
            processPendingCloudCmdQueue()
        }
    }

    private func extractCmdInt64(_ val: Any?) -> Int64 {
        if let i64 = val as? Int64 { return i64 }
        if let i = val as? Int { return Int64(i) }
        if let d = val as? Double, d.isFinite { return Int64(d) }
        if let n = val as? NSNumber { return n.int64Value }
        if let s = val as? String, let parsed = Int64(s) { return parsed }
        return 0
    }

    private func handlePhoneCommandPayload(_ dict: [String: Any]) {
        var merged = dict
        if let cmdJson = dict["command_json"] as? String,
           let cmdData = cmdJson.data(using: .utf8),
           let parsedCmd = try? JSONSerialization.jsonObject(with: cmdData) as? [String: Any] {
            for (k, v) in parsedCmd where merged[k] == nil {
                merged[k] = v
            }
            if merged["cmdType"] == nil, let t = parsedCmd["type"] as? String {
                merged["cmdType"] = t
            }
        }

        guard let cmdType = merged["cmdType"] as? String else { return }
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let cmdTs = extractCmdInt64(merged["ts"] ?? merged["_ts"] ?? merged["updated_at"])

        switch cmdType {
        case "SET_SENSITIVITY":
            if let sens = merged["sensitivityLevel"] as? Int {
                sensitivityLevel = max(0, min(2, sens))
                UserDefaults.standard.set(sensitivityLevel, forKey: "sensitivityLevel")
            }
        case "TOGGLE_AUTO_DETECT":
            if let enabled = merged["enabled"] as? Bool {
                autoDetectEnabled = enabled
                UserDefaults.standard.set(enabled, forKey: "autoDetectEnabled_v2")
                syncShotDetectionMotionSensors()
            }
            if let sens = merged["sensitivityLevel"] as? Int {
                sensitivityLevel = max(0, min(2, sens))
                UserDefaults.standard.set(sensitivityLevel, forKey: "sensitivityLevel")
            }
        case "ANALYSIS_MANUAL_START":
            if cmdTs > 0 {
                if cmdTs == lastHandledStartAt || cmdTs == lastConsumedPhoneStartTs { return }
                if !manualAnalysisRecording && abs(nowMs - cmdTs) > 45_000 {
                    lastHandledStartAt = cmdTs
                    lastConsumedPhoneStartTs = cmdTs
                    return
                }
                lastHandledStartAt = cmdTs
            }
            hasSeededManualBaseline = true
            autoDetectEnabled = false
            UserDefaults.standard.set(false, forKey: "autoDetectEnabled_v2")
            if !analysisMode {
                analysisMode = true
            }
            syncShotDetectionMotionSensors()
            let startLag: Int64 = (cmdTs > 0 && abs(nowMs - cmdTs) <= 9_000) ? max(0, nowMs - cmdTs) : 0
            startManualAnalysis(notifyPhone: false, lagMs: startLag, phoneStartTs: cmdTs)
        case "ANALYSIS_MANUAL_STOP":
            if cmdTs > 0 {
                if cmdTs == lastHandledStopAt { return }
                if !manualAnalysisRecording && abs(nowMs - cmdTs) > 45_000 {
                    lastHandledStopAt = cmdTs
                    return
                }
                lastHandledStopAt = cmdTs
            }
            hasSeededManualBaseline = true
            let stopLag: Int64 = (cmdTs > 0 && abs(nowMs - cmdTs) <= 9_000) ? max(0, nowMs - cmdTs) : 0
            if manualAnalysisRecording {
                stopManualAnalysis(notifyPhone: false, lagMs: stopLag, phoneStopTs: cmdTs)
            } else {
                emitLateManualWindowFromPhone(
                    phoneStartTs: lastHandledStartAt,
                    phoneStopTs: cmdTs > 0 ? cmdTs : nowMs,
                    stopLagMs: stopLag
                )
            }
        case "CALIBRATE_ZERO", "ANALYSIS_CALIBRATE_ZERO":
            let calTs = extractCmdInt64(merged["calibrateZeroAt"]) > 0 ? extractCmdInt64(merged["calibrateZeroAt"]) : cmdTs
            if calTs > 0 {
                if calTs == lastHandledCalibrateAt { return }
                lastHandledCalibrateAt = calTs
            }
            calibrateZeroReference(notifyPhone: true)
        case "ZERO_VECTOR", "ANALYSIS_ZERO_VECTOR":
            if let vec = merged["zeroGravityVec"] as? [Double],
               let normVec = Self.normalizeZeroVecToMs2(vec) {
                calibratedZeroVec = normVec
                WKInterfaceDevice.current().play(.click)
            } else if let nums = merged["zeroGravityVec"] as? [NSNumber],
                      let normVec = Self.normalizeZeroVecToMs2(nums.map { $0.doubleValue }) {
                calibratedZeroVec = normVec
                WKInterfaceDevice.current().play(.click)
            }
        default:
            break
        }
    }

    private func handleIncomingPhoneContext(_ dict: [String: Any]) {
        if let msgType = dict["type"] as? String {
            if msgType == "PING" {
                DispatchQueue.main.async {
                    self.isPhoneConnected = true
                    self.adoptPhoneCloudTokensIfValid(from: dict, inner: nil)
                }
                return
            }
            if msgType == "HR_REQUEST" {
                DispatchQueue.main.async {
                    self.isPhoneConnected = true
                    self.startHeartRateStreamingIfSupported()
                    if self.heartRateBpm >= 30 {
                        self.sendHeartRateStatusToPhone(bpm: self.heartRateBpm, status: "ok")
                    }
                }
                return
            }
            if msgType == "PHONE_COMMAND" {
                DispatchQueue.main.async {
                    self.isPhoneConnected = true
                    self.lastActivityMs = Int64(Date().timeIntervalSince1970 * 1000)
                    self.handlePhoneCommandPayload(dict)
                    self.scheduleNextCloudPoll()
                }
                return
            }
        }

        guard let snapStr = dict["snapshot_json"] as? String,
              let data = snapStr.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            DispatchQueue.main.async {
                self.adoptPhoneCloudTokensIfValid(from: dict, inner: nil)
            }
            return
        }

        let obj = (json["payload"] as? [String: Any]) ?? json
        DispatchQueue.main.async {
            self.isPhoneConnected = WCSession.default.isReachable
            self.adoptPhoneCloudTokensIfValid(from: dict, inner: obj)

            let sessionActive = (obj["sessionActive"] as? Bool) ?? true
            let incomingSessionId = (obj["sessionId"] as? String) ?? ""
            let nextArrows = (obj["arrowsCount"] as? Int) ?? self.arrowCount
            let nextScore = (obj["totalScore"] as? Int) ?? self.totalScore
            let nextEndIdx = (obj["currentEndIndex"] as? Int) ?? (self.currentEnd - 1)
            let nextEndArrows = ((obj["currentEndArrows"] as? [String]) ?? self.currentEndArrows).joined(separator: ",")
            let nextDistM = (obj["distanceM"] as? Int) ?? self.distanceM
            let nextSens = (obj["sensitivityLevel"] as? Int) ?? self.sensitivityLevel
            let nextAuto = (obj["autoDetectEnabled"] as? Bool) ?? self.autoDetectEnabled
            let nextCalSig = (obj["analysisCalibrationJson"] as? String) ?? ""
            let phoneSig = "\(sessionActive ? 1 : 0)|\(incomingSessionId)|\(nextArrows)|\(nextScore)|\(nextEndIdx)|\(nextEndArrows)|\(nextDistM)|\(nextSens)|\(nextAuto ? 1 : 0)|\(nextCalSig.hashValue)"

            if self.lastPhoneContextSig.isEmpty {
                self.lastPhoneContextSig = phoneSig
            } else if self.lastPhoneContextSig != phoneSig {
                self.lastPhoneContextSig = phoneSig
                self.lastActivityMs = Int64(Date().timeIntervalSince1970 * 1000)
                self.scheduleNextCloudPoll()
            }

            let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
            let recentlyActed = (nowMs - self.lastLocalActionMs) < 2_500

            if !sessionActive || (!incomingSessionId.isEmpty && !self.currentSessionId.isEmpty && incomingSessionId != self.currentSessionId) {
                if !sessionActive {
                    self.stopHeartRateStreaming()
                }
                self.resetSessionCounters(newSessionId: sessionActive ? incomingSessionId : "")
                if !sessionActive {
                    return
                }
            } else if !incomingSessionId.isEmpty && self.currentSessionId.isEmpty {
                self.currentSessionId = incomingSessionId
                UserDefaults.standard.set(incomingSessionId, forKey: "currentSessionId")
            }

            let nextAnalysis = (obj["analysisMode"] as? Bool) ?? ((obj["practiceType"] as? String) == "Análisis")
            if sessionActive && (!incomingSessionId.isEmpty || nextArrows > 0 || nextAnalysis) && self.workoutSession == nil {
                self.startHeartRateStreamingIfSupported()
            }

            if !recentlyActed {
                if let arrows = obj["arrowsCount"] as? Int { self.arrowCount = max(0, arrows) }
                if let score = obj["totalScore"] as? Int { self.totalScore = max(0, score) }
                if let curIdx = obj["currentEndIndex"] as? Int { self.currentEnd = max(1, curIdx + 1) }
                if let endArrows = obj["currentEndArrows"] as? [String] { self.currentEndArrows = endArrows }
            }

            if let distM = obj["distanceM"] as? Int { self.distanceM = max(5, distM) }
            if let lbs = obj["bowPoundageLbs"] as? Double { self.bowPoundageLbs = max(12.0, lbs) }
            else if let lbsInt = obj["bowPoundageLbs"] as? Int { self.bowPoundageLbs = max(12.0, Double(lbsInt)) }
            if let wKg = (obj["athleteWeightKg"] as? Double) ?? (obj["weightKg"] as? Double),
               wKg >= 25.0 && wKg <= 250.0 {
                self.athleteWeightKg = wKg
                UserDefaults.standard.set(wKg, forKey: self.weightKgPrefsKey)
            }
            if let pt = obj["practiceType"] as? String, !pt.isEmpty {
                self.practiceTypeStr = pt
                UserDefaults.standard.set(pt, forKey: self.practiceTypePrefsKey)
            }
            if let bt = obj["bowType"] as? String, !bt.isEmpty {
                self.bowTypeStr = bt
            }
            if let perEnd = obj["arrowsPerEnd"] as? Int { self.arrowsPerEnd = max(1, perEnd) }
            if let ends = obj["endsCount"] as? Int { self.endsCount = max(1, ends) }
            if let sens = obj["sensitivityLevel"] as? Int {
                self.sensitivityLevel = max(0, min(2, sens))
                UserDefaults.standard.set(self.sensitivityLevel, forKey: "sensitivityLevel")
            }
            if let walked = obj["distanceWalkedM"] as? Double {
                self.distanceWalkedM = max(self.distanceWalkedM, walked)
            } else if let walkedInt = obj["distanceWalkedM"] as? Int {
                self.distanceWalkedM = max(self.distanceWalkedM, Double(walkedInt))
            }
            if let kcal = obj["activeKcal"] as? Int { self.syncedActiveKcal = kcal }

            var needSensorSync = false
            if let autoDet = obj["autoDetectEnabled"] as? Bool {
                let effectiveAuto = nextAnalysis ? autoDet : self.autoDetectEnabled
                if self.autoDetectEnabled != effectiveAuto {
                    self.autoDetectEnabled = effectiveAuto
                    UserDefaults.standard.set(effectiveAuto, forKey: "autoDetectEnabled_v2")
                    needSensorSync = true
                }
            }
            if self.analysisMode != nextAnalysis {
                self.analysisMode = nextAnalysis
                if nextAnalysis && self.screenIndex == 0 && !self.isEditingCode {
                    self.screenIndex = 1
                }
                if !nextAnalysis {
                    self.manualAnalysisRecording = false
                    self.manualStartPhoneTs = 0
                    self.manualTimer?.invalidate()
                }
                needSensorSync = true
            }
            if needSensorSync {
                self.syncShotDetectionMotionSensors()
            }

            if let vec = obj["zeroGravityVec"] as? [Double],
               let normVec = Self.normalizeZeroVecToMs2(vec) {
                self.calibratedZeroVec = normVec
            } else if let nums = obj["zeroGravityVec"] as? [NSNumber],
                      let normVec = Self.normalizeZeroVecToMs2(nums.map { $0.doubleValue }) {
                self.calibratedZeroVec = normVec
            }

            if let calJson = obj["analysisCalibrationJson"] as? String, !calJson.isEmpty {
                let phoneUpd = self.extractCmdInt64(obj["updatedAt"] ?? dict["updated_at"])
                self.applyCalibrationJson(calJson, nowMs: nowMs, phoneUpdatedAtMs: phoneUpd, defaultLagMs: 0)
            }

            if let cmdType = obj["type"] as? String, cmdType != "STATE_UPDATE" {
                var cmdDict = obj
                cmdDict["cmdType"] = cmdType
                self.handlePhoneCommandPayload(cmdDict)
            }
        }
    }
}

// MARK: - SwiftUI Views (40mm/41mm Safe, >=34pt Tap Targets, Zero Truncation)

struct ArcheryWatchPagerView: View {
    @ObservedObject var vm: WatchSessionViewModel

    var body: some View {
        TabView(selection: $vm.screenIndex) {
            CloudCodeWatchScreen(vm: vm).tag(0)
            CounterWatchScreen(vm: vm).tag(1)
            ScorePadWatchScreen(vm: vm).tag(2)
            BiometricsWatchScreen(vm: vm).tag(3)
            SummaryWatchScreen(vm: vm).tag(4)
        }
        .tabViewStyle(.page)
        .onAppear { vm.markUserActivity(isWriteAction: false) }
        .onPlayPauseCommand {
            vm.handleHardwarePrimaryAction()
        }
    }
}

struct WatchBrandHeaderView: View {
    let pillText: String
    var isYellowPill: Bool = false
    var isMutedPill: Bool = false
    var isAlertPill: Bool = false

    var body: some View {
        let accentColor: Color = {
            if isAlertPill { return Color(red: 1, green: 30/255, blue: 30/255) }
            if isMutedPill { return Color.white.opacity(0.35) }
            if isYellowPill { return Color(red: 1, green: 229/255, blue: 0) }
            return Color(red: 0/255, green: 168/255, blue: 243/255)
        }()
        let bgFill: Color = {
            if isAlertPill { return Color(red: 24/255, green: 7/255, blue: 9/255) }
            if isMutedPill { return Color(red: 10/255, green: 13/255, blue: 19/255) }
            if isYellowPill { return Color(red: 16/255, green: 16/255, blue: 6/255) }
            return Color(red: 4/255, green: 11/255, blue: 18/255)
        }()

        VStack(spacing: 3) {
            Image("brand_logo_full")
                .resizable()
                .scaledToFit()
                .frame(height: 10)
            HStack(spacing: 4) {
                Circle()
                    .fill(accentColor)
                    .frame(width: 4.5, height: 4.5)
                Text(pillText)
                    .font(.system(size: 8, weight: .heavy, design: .rounded))
                    .foregroundColor(.white)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .allowsTightening(true)
            }
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .background(bgFill)
            .overlay(
                Capsule().stroke(accentColor.opacity(0.55), lineWidth: 1)
            )
            .clipShape(Capsule())
        }
    }
}

struct CounterWatchScreen: View {
    @ObservedObject var vm: WatchSessionViewModel

    private var digits: [String] {
        String(format: "%04d", min(9999, max(0, vm.arrowCount))).map { String($0) }
    }

    var body: some View {
        let syncedNow = vm.isPhoneConnected || vm.isCloudSynced
        if vm.analysisMode {
            VStack(spacing: 6) {
                WatchBrandHeaderView(
                    pillText: vm.manualAnalysisRecording
                        ? String(format: "%@ · %.1fs", vm.tr("GRABANDO", "REC"), vm.manualAnalysisElapsedSec)
                        : (vm.arrowCount > 0
                            ? "\(vm.tr("TIRO", "SHOT")) \(vm.arrowCount) · \(vm.distanceM)M"
                            : "\(vm.tr("ANÁLISIS · LISTO", "ANALYSIS · READY"))"),
                    isYellowPill: vm.manualAnalysisRecording,
                    isMutedPill: false
                )

                Text(
                    vm.manualAnalysisRecording
                        ? String(format: "%@ · %.1f s", vm.tr("EN CURSO", "ACTIVE"), vm.manualAnalysisElapsedSec)
                        : (vm.lastAnalysisStabPct > 0
                            ? "\(vm.tr("ESTABILIDAD", "STABILITY")) \(vm.lastAnalysisStabPct)%"
                            : vm.tr("PULSA INICIO PARA MEDIR", "TAP START TO MEASURE"))
                )
                .font(.system(size: 10.5, weight: .black, design: .rounded).monospacedDigit())
                .foregroundColor(vm.manualAnalysisRecording ? Color(red: 1, green: 229/255, blue: 0) : .white)
                .multilineTextAlignment(.center)
                .lineLimit(2)
                .minimumScaleFactor(0.7)
                .padding(.horizontal, 4)
                .frame(maxWidth: .infinity, minHeight: 36)
                .background(Color(red: 11/255, green: 14/255, blue: 21/255))
                .cornerRadius(9)
                .overlay(
                    RoundedRectangle(cornerRadius: 9)
                        .stroke(
                            vm.manualAnalysisRecording
                                ? Color(red: 1, green: 229/255, blue: 0).opacity(0.8)
                                : Color(red: 0, green: 191/255, blue: 1).opacity(0.6),
                            lineWidth: 1.1
                        )
                )

                HStack(spacing: 7) {
                    Button(action: { vm.startManualAnalysis(notifyPhone: true) }) {
                        Text(vm.tr("▶ INICIO", "▶ START"))
                            .font(.system(size: 11, weight: .black, design: .rounded))
                            .foregroundColor(vm.manualAnalysisRecording ? .white.opacity(0.55) : .black)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                            .frame(maxWidth: .infinity, minHeight: 38)
                            .background(
                                vm.manualAnalysisRecording
                                    ? Color(red: 9/255, green: 19/255, blue: 30/255)
                                    : Color(red: 0, green: 191/255, blue: 1)
                            )
                            .cornerRadius(11)
                    }
                    .buttonStyle(.plain)
                    .disabled(vm.manualAnalysisRecording)

                    Button(action: { vm.stopManualAnalysis(notifyPhone: true) }) {
                        Text(vm.tr("■ FINAL", "■ END"))
                            .font(.system(size: 11, weight: .black, design: .rounded))
                            .foregroundColor(vm.manualAnalysisRecording ? .white : .white.opacity(0.4))
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                            .frame(maxWidth: .infinity, minHeight: 38)
                            .background(
                                vm.manualAnalysisRecording
                                    ? Color(red: 1, green: 30/255, blue: 30/255)
                                    : Color(red: 17/255, green: 21/255, blue: 30/255)
                            )
                            .cornerRadius(11)
                    }
                    .buttonStyle(.plain)
                    .disabled(!vm.manualAnalysisRecording)
                }
            }
            .padding(.horizontal, 8)
        } else {
            VStack(spacing: 5) {
                WatchBrandHeaderView(
                    pillText: vm.currentStatusPillLabel,
                    isYellowPill: vm.pendingQueueCount > 0 && !syncedNow,
                    isMutedPill: !syncedNow && vm.pendingQueueCount == 0
                )

                VStack(spacing: 3) {
                    Text(
                        vm.isScoredPractice
                            ? vm.tr("PUNTUACIÓN · FLECHAS", "SCORING · ARROWS")
                            : vm.tr("VOLUMEN · FLECHAS", "VOLUME · ARROWS")
                    )
                    .font(.system(size: 7.5, weight: .bold, design: .rounded))
                    .foregroundColor(.gray)
                    .lineLimit(1)
                    .minimumScaleFactor(0.65)

                    HStack(spacing: 4) {
                        ForEach(0..<4, id: \.self) { idx in
                            Text(digits[idx])
                                .font(.system(size: 20, weight: .black, design: .rounded).monospacedDigit())
                                .foregroundColor(idx == 3 ? Color(red: 1, green: 229/255, blue: 0) : .white)
                                .frame(maxWidth: .infinity, minHeight: 34)
                                .background(Color(red: 11/255, green: 14/255, blue: 21/255))
                                .cornerRadius(6)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 6)
                                        .stroke(idx == 3 ? Color(red: 1, green: 229/255, blue: 0) : Color.white.opacity(0.14), lineWidth: 1)
                                )
                        }
                    }
                }
                .padding(5)
                .background(Color(red: 7/255, green: 9/255, blue: 14/255))
                .overlay(
                    RoundedRectangle(cornerRadius: 10)
                        .stroke(Color.white.opacity(0.10), lineWidth: 1)
                )
                .cornerRadius(10)

                HStack(spacing: 7) {
                    Button(action: { vm.incrementArrow(delta: -1) }) {
                        Text("−1")
                            .font(.system(size: 15, weight: .black, design: .rounded).monospacedDigit())
                            .foregroundColor(.white)
                            .frame(maxWidth: .infinity, minHeight: 38)
                            .background(Color(red: 24/255, green: 7/255, blue: 9/255))
                            .cornerRadius(11)
                            .overlay(
                                RoundedRectangle(cornerRadius: 11)
                                    .stroke(Color(red: 1, green: 30/255, blue: 30/255).opacity(0.78), lineWidth: 1.2)
                            )
                    }
                    .buttonStyle(.plain)

                    Button(action: { vm.incrementArrow(delta: 1) }) {
                        Text("+1")
                            .font(.system(size: 15, weight: .black, design: .rounded).monospacedDigit())
                            .foregroundColor(.white)
                            .frame(maxWidth: .infinity, minHeight: 38)
                            .background(Color(red: 6/255, green: 21/255, blue: 35/255))
                            .cornerRadius(11)
                            .overlay(
                                RoundedRectangle(cornerRadius: 11)
                                    .stroke(Color(red: 0, green: 168/255, blue: 243/255), lineWidth: 1.2)
                            )
                    }
                    .buttonStyle(.plain)
                }

                VStack(spacing: 1) {
                    Text("\(vm.walkedPrimaryString) · \(vm.activeKcal) kcal")
                        .font(.system(size: 9.5, weight: .heavy, design: .rounded).monospacedDigit())
                        .foregroundColor(.white)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                    Text("\(vm.tr("TANDA", "END")) \(vm.currentEnd) · \(vm.distanceM) M")
                        .font(.system(size: 7.5, weight: .bold, design: .rounded).monospacedDigit())
                        .foregroundColor(.gray)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
                .onTapGesture {
                    vm.screenIndex = 2
                    vm.markUserActivity(isWriteAction: false)
                }
            }
            .padding(.horizontal, 8)
        }
    }
}

struct ScorePadWatchScreen: View {
    @ObservedObject var vm: WatchSessionViewModel
    private let scoreKeys = ["X", "10", "9", "8", "7", "6", "5", "4", "3", "2", "1", "M"]

    private func fgColor(for key: String) -> Color {
        if ["X", "10", "9"].contains(key) {
            return Color(red: 1, green: 229/255, blue: 0)
        }
        if key == "M" {
            return Color(red: 203/255, green: 213/255, blue: 225/255)
        }
        return .white
    }

    private func bgColor(for key: String) -> Color {
        if ["X", "10", "9"].contains(key) {
            return Color(red: 18/255, green: 17/255, blue: 7/255)
        }
        if ["8", "7"].contains(key) {
            return Color(red: 22/255, green: 7/255, blue: 8/255)
        }
        if ["6", "5"].contains(key) {
            return Color(red: 6/255, green: 19/255, blue: 32/255)
        }
        return Color(red: 11/255, green: 14/255, blue: 21/255)
    }

    private func borderColor(for key: String) -> Color {
        if ["X", "10", "9"].contains(key) {
            return Color(red: 1, green: 229/255, blue: 0)
        }
        if ["8", "7"].contains(key) {
            return Color(red: 1, green: 30/255, blue: 30/255)
        }
        if ["6", "5"].contains(key) {
            return Color(red: 0, green: 168/255, blue: 243/255)
        }
        return Color(red: 71/255, green: 85/255, blue: 105/255)
    }

    var body: some View {
        let totalSlots = max(1, min(30, vm.arrowsPerEnd))
        let colsPerRow = min(6, totalSlots)
        let slotColumns = Array(repeating: GridItem(.flexible(), spacing: 3), count: colsPerRow)
        let endComplete = vm.currentEndArrows.count >= vm.arrowsPerEnd

        ScrollView(.vertical, showsIndicators: true) {
            VStack(spacing: 5) {
                Image("brand_logo_full")
                    .resizable()
                    .scaledToFit()
                    .frame(height: 9.5)

                HStack(spacing: 4) {
                    Text("\(vm.tr("TANDA", "END")) \(vm.currentEnd)/\(vm.endsCount)")
                        .font(.system(size: 8.5, weight: .heavy, design: .rounded).monospacedDigit())
                        .foregroundColor(.white)
                        .lineLimit(1)
                        .minimumScaleFactor(0.65)
                    Spacer(minLength: 2)
                    Text("\(vm.totalScore) PTS")
                        .font(.system(size: 9, weight: .black, design: .rounded).monospacedDigit())
                        .foregroundColor(Color(red: 1, green: 229/255, blue: 0))
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
                .padding(.horizontal, 7)
                .padding(.vertical, 3)
                .background(Color(red: 5/255, green: 13/255, blue: 23/255))
                .overlay(
                    Capsule().stroke(Color(red: 0, green: 168/255, blue: 243/255).opacity(0.7), lineWidth: 1)
                )
                .clipShape(Capsule())

                // Displays ALL arrow slots even when arrowsPerEnd > 6 (wraps cleanly into rows of 6)
                LazyVGrid(columns: slotColumns, spacing: 3) {
                    ForEach(0..<totalSlots, id: \.self) { idx in
                        let filled = idx < vm.currentEndArrows.count
                        let val = filled ? vm.currentEndArrows[idx] : "–"
                        Text(val)
                            .font(.system(size: 9, weight: .heavy, design: .rounded).monospacedDigit())
                            .foregroundColor(filled ? fgColor(for: val) : .gray)
                            .lineLimit(1)
                            .minimumScaleFactor(0.65)
                            .frame(maxWidth: .infinity, minHeight: 18)
                            .background(Color(red: 7/255, green: 9/255, blue: 14/255))
                            .cornerRadius(4)
                            .overlay(
                                RoundedRectangle(cornerRadius: 4)
                                    .stroke(filled ? borderColor(for: val) : Color.white.opacity(0.16), lineWidth: 1)
                            )
                    }
                }

                if !vm.scorepadHintText.isEmpty {
                    Text(vm.scorepadHintText)
                        .font(.system(size: 8, weight: .heavy, design: .rounded))
                        .foregroundColor(Color(red: 1, green: 229/255, blue: 0))
                        .lineLimit(1)
                        .minimumScaleFactor(0.65)
                }

                // XL 4x3 Score Grid (>= 34pt tactile height across all watch sizes)
                LazyVGrid(
                    columns: [
                        GridItem(.flexible(), spacing: 4),
                        GridItem(.flexible(), spacing: 4),
                        GridItem(.flexible(), spacing: 4),
                        GridItem(.flexible(), spacing: 4)
                    ],
                    spacing: 4
                ) {
                    ForEach(scoreKeys, id: \.self) { key in
                        Button(action: { vm.recordScore(key) }) {
                            Text(key)
                                .font(.system(size: 16, weight: .black, design: .rounded).monospacedDigit())
                                .foregroundColor(fgColor(for: key))
                                .frame(maxWidth: .infinity, minHeight: 34)
                                .background(bgColor(for: key))
                                .cornerRadius(7)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 7)
                                        .stroke(borderColor(for: key), lineWidth: 1.2)
                                )
                        }
                        .buttonStyle(.plain)
                    }
                }

                HStack(spacing: 5) {
                    Button(action: { vm.undoLastScore() }) {
                        Text(vm.tr("BORRAR", "DEL"))
                            .font(.system(size: 9.5, weight: .heavy, design: .rounded))
                            .foregroundColor(.white)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                            .frame(maxWidth: .infinity, minHeight: 34)
                            .background(Color(red: 11/255, green: 14/255, blue: 21/255))
                            .overlay(
                                Capsule().stroke(Color(red: 71/255, green: 85/255, blue: 105/255), lineWidth: 1.1)
                            )
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)

                    Button(action: { vm.advanceToNextEnd() }) {
                        Text(vm.tr("SIG. TANDA", "NEXT END"))
                            .font(.system(size: 9.5, weight: .heavy, design: .rounded))
                            .foregroundColor(endComplete ? .white : .white.opacity(0.5))
                            .lineLimit(1)
                            .minimumScaleFactor(0.65)
                            .frame(maxWidth: .infinity, minHeight: 34)
                            .background(
                                endComplete
                                    ? Color(red: 6/255, green: 21/255, blue: 35/255)
                                    : Color(red: 11/255, green: 14/255, blue: 21/255)
                            )
                            .overlay(
                                Capsule().stroke(
                                    endComplete
                                        ? Color(red: 0, green: 168/255, blue: 243/255)
                                        : Color.white.opacity(0.2),
                                    lineWidth: 1.1
                                )
                            )
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 5)
            .padding(.bottom, 6)
        }
    }
}

struct BiometricsWatchScreen: View {
    @ObservedObject var vm: WatchSessionViewModel

    private var hrStatusLabel: String {
        if vm.heartRateBpm >= 30 {
            return "\(vm.heartRateBpm) BPM"
        }
        switch vm.hrSensorStatus {
        case "permission_denied", "no_samples":
            return vm.tr("SIN PERMISO SALUD", "CHECK HEALTH ACCESS")
        case "unavailable":
            return vm.tr("SENSOR NO DISP.", "SENSOR N/A")
        case "connecting", "streaming":
            return vm.tr("MIDIENDO PULSO", "MEASURING HR")
        default:
            return vm.tr("TOCA PARA MEDIR", "TAP TO MEASURE")
        }
    }

    var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(spacing: 6) {
                WatchBrandHeaderView(
                    pillText: vm.tr("BIOMETRÍA · PASOS", "BIOMETRICS · STEPS"),
                    isYellowPill: true
                )

                VStack(alignment: .leading, spacing: 2) {
                    HStack {
                        Text(vm.tr("PULSO EN VIVO", "LIVE HEART RATE"))
                            .font(.system(size: 7.5, weight: .bold, design: .rounded))
                            .foregroundColor(.gray)
                        Spacer()
                        if vm.avgHeartRateBpm >= 30 {
                            Text("\(vm.tr("PROM", "AVG")) \(vm.avgHeartRateBpm) · MÁX \(vm.maxHeartRateBpm)")
                                .font(.system(size: 7.5, weight: .heavy, design: .rounded).monospacedDigit())
                                .foregroundColor(Color(red: 1, green: 30/255, blue: 30/255))
                                .lineLimit(1)
                                .minimumScaleFactor(0.65)
                        }
                    }
                    Text(hrStatusLabel)
                        .font(.system(size: 13.5, weight: .black, design: .rounded).monospacedDigit())
                        .foregroundColor(vm.heartRateBpm >= 30 ? .white : Color.white.opacity(0.75))
                        .lineLimit(1)
                        .minimumScaleFactor(0.65)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(7)
                .background(Color(red: 7/255, green: 9/255, blue: 14/255))
                .cornerRadius(8)
                .onTapGesture {
                    vm.startHeartRateStreamingIfSupported()
                }

                VStack(alignment: .leading, spacing: 2) {
                    HStack {
                        Text(vm.tr("DISTANCIA", "DISTANCE"))
                            .font(.system(size: 7.5, weight: .bold, design: .rounded))
                            .foregroundColor(.gray)
                        Spacer()
                        Text("\(vm.stepsCount) \(vm.tr("PASOS", "STEPS"))")
                            .font(.system(size: 7.5, weight: .heavy, design: .rounded).monospacedDigit())
                            .foregroundColor(Color(red: 0, green: 168/255, blue: 243/255))
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                    }
                    Text(vm.walkedDualString)
                        .font(.system(size: 13, weight: .black, design: .rounded).monospacedDigit())
                        .foregroundColor(.white)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(7)
                .background(Color(red: 7/255, green: 9/255, blue: 14/255))
                .cornerRadius(8)

                VStack(alignment: .leading, spacing: 2) {
                    Text(vm.tr("GASTO ENERGÉTICO", "ACTIVE ENERGY"))
                        .font(.system(size: 7.5, weight: .bold, design: .rounded))
                        .foregroundColor(.gray)
                    Text("\(vm.activeKcal) kcal")
                        .font(.system(size: 13.5, weight: .black, design: .rounded).monospacedDigit())
                        .foregroundColor(.white)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(7)
                .background(Color(red: 7/255, green: 9/255, blue: 14/255))
                .cornerRadius(8)

                Button(action: { vm.syncTelemetryManual() }) {
                    Text(vm.tr("SINCRONIZAR", "SYNC NOW"))
                        .font(.system(size: 9.5, weight: .heavy, design: .rounded))
                        .foregroundColor(.white)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .frame(maxWidth: .infinity, minHeight: 34)
                        .background(Color(red: 6/255, green: 21/255, blue: 35/255))
                        .overlay(
                            Capsule().stroke(Color(red: 0, green: 168/255, blue: 243/255), lineWidth: 1.1)
                        )
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 8)
            .padding(.bottom, 6)
        }
    }
}

struct SummaryWatchScreen: View {
    @ObservedObject var vm: WatchSessionViewModel

    var body: some View {
        let syncedNow = vm.isPhoneConnected || vm.isCloudSynced || !vm.cloudSessionToken.isEmpty
        ScrollView(.vertical, showsIndicators: false) {
            VStack(spacing: 6) {
                WatchBrandHeaderView(
                    pillText: syncedNow
                        ? vm.tr("RESUMEN · CONECTADO", "SUMMARY · SYNCED")
                        : vm.tr("RESUMEN · LOCAL", "SUMMARY · LOCAL"),
                    isMutedPill: !syncedNow
                )

                HStack(spacing: 5) {
                    VStack(spacing: 2) {
                        Text(vm.tr("FLECHAS", "ARROWS"))
                            .font(.system(size: 7.5, weight: .bold, design: .rounded))
                            .foregroundColor(.gray)
                            .lineLimit(1)
                            .minimumScaleFactor(0.65)
                        Text("\(vm.arrowCount)")
                            .font(.system(size: 15, weight: .black, design: .rounded).monospacedDigit())
                            .foregroundColor(.white)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(6)
                    .background(Color(red: 7/255, green: 9/255, blue: 14/255))
                    .cornerRadius(8)

                    VStack(spacing: 2) {
                        Text(vm.tr("PUNTAJE", "SCORE"))
                            .font(.system(size: 7.5, weight: .bold, design: .rounded))
                            .foregroundColor(.gray)
                            .lineLimit(1)
                            .minimumScaleFactor(0.65)
                        Text("\(vm.totalScore)")
                            .font(.system(size: 15, weight: .black, design: .rounded).monospacedDigit())
                            .foregroundColor(Color(red: 1, green: 229/255, blue: 0))
                    }
                    .frame(maxWidth: .infinity)
                    .padding(6)
                    .background(Color(red: 7/255, green: 9/255, blue: 14/255))
                    .cornerRadius(8)
                }

                Text("\(vm.walkedPrimaryString) · \(vm.activeKcal) kcal")
                    .font(.system(size: 10, weight: .heavy, design: .rounded).monospacedDigit())
                    .foregroundColor(.white)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)

                Button(action: { vm.requestFinishSession() }) {
                    Text(vm.tr("GUARDAR SESIÓN", "SAVE SESSION"))
                        .font(.system(size: 10, weight: .black, design: .rounded))
                        .foregroundColor(.white)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .frame(maxWidth: .infinity, minHeight: 36)
                        .background(Color(red: 6/255, green: 21/255, blue: 35/255))
                        .overlay(
                            Capsule().stroke(Color(red: 0, green: 168/255, blue: 243/255), lineWidth: 1.2)
                        )
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 8)
            .padding(.bottom, 6)
        }
        .confirmationDialog(
            vm.tr("¿Guardar y finalizar sesión?", "Save and finish session?"),
            isPresented: $vm.showFinishConfirmation,
            titleVisibility: .visible
        ) {
            Button(vm.tr("Confirmar y Guardar", "Confirm & Save")) {
                vm.confirmFinishSession()
            }
            Button(vm.tr("Cancelar", "Cancel"), role: .cancel) {}
        } message: {
            Text("\(vm.arrowCount) \(vm.tr("flechas", "arrows")) · \(vm.totalScore) pts")
        }
        .alert(
            vm.tr("Reloj sin vincular", "Watch Not Linked"),
            isPresented: $vm.showUnlinkedSaveWarning
        ) {
            Button(vm.tr("Vincular Código", "Link Code")) {
                vm.screenIndex = 0
            }
            Button(vm.tr("Descartar Local", "Discard Local"), role: .destructive) {
                vm.discardLocalUnlinkedSession()
            }
            Button(vm.tr("Cancelar", "Cancel"), role: .cancel) {}
        } message: {
            Text(
                vm.tr(
                    "Vincula tu reloj en la pantalla de Código Nube para enviar tus flechas y pasos antes de reiniciar.",
                    "Link your watch on the Cloud Code screen to sync your arrows and steps before resetting."
                )
            )
        }
    }
}

struct CloudCodeWatchScreen: View {
    @ObservedObject var vm: WatchSessionViewModel
    @State private var crownAccumulator: Double = 500.0
    @State private var lastCrownStep: Int = 500

    var body: some View {
        let hasError = !vm.cloudStatusMessage.isEmpty
        let headerText: String = {
            if vm.isClaimingPairing {
                return vm.tr("VERIFICANDO CÓDIGO", "VERIFYING CODE")
            }
            if hasError {
                return vm.cloudStatusMessage
            }
            if vm.isEditingCode {
                return "\(vm.tr("EDITAR", "EDIT")) \(vm.editDigitPos + 1)/3"
            }
            if vm.isCloudSynced {
                return vm.tr("CÓDIGO NUBE · SYNC", "CLOUD CODE · SYNC")
            }
            if vm.linkRequestPublished {
                return vm.tr("INGRESA EN CELULAR", "ENTER ON PHONE")
            }
            return vm.hasPairingCode
                ? vm.tr("CÓDIGO NUBE", "CLOUD CODE")
                : vm.tr("INGRESA 3 DÍGITOS", "ENTER 3 DIGITS")
        }()

        ScrollView(.vertical, showsIndicators: false) {
            VStack(spacing: 6) {
                WatchBrandHeaderView(
                    pillText: headerText,
                    isYellowPill: vm.isEditingCode || vm.isClaimingPairing,
                    isMutedPill: !vm.isCloudSynced && !vm.isEditingCode && !hasError && !vm.isClaimingPairing,
                    isAlertPill: hasError
                )

                HStack(spacing: 6) {
                    ForEach(0..<3, id: \.self) { idx in
                        let isSel = (idx == vm.editDigitPos)
                        Button(action: {
                            if vm.editDigitPos == idx && vm.isEditingCode {
                                vm.adjustSelectedCodeDigit(delta: 1)
                            } else {
                                vm.editDigitPos = idx
                                vm.isEditingCode = true
                                vm.markUserActivity(isWriteAction: true)
                                WKInterfaceDevice.current().play(.click)
                            }
                        }) {
                            Text("\(vm.pairingDigits[idx])")
                                .font(.system(size: 20, weight: .black, design: .rounded).monospacedDigit())
                                .foregroundColor(isSel ? .white : Color(red: 1, green: 229/255, blue: 0))
                                .frame(maxWidth: .infinity, minHeight: 40)
                                .background(
                                    isSel
                                        ? Color(red: 8/255, green: 21/255, blue: 35/255)
                                        : Color(red: 11/255, green: 14/255, blue: 21/255)
                                )
                                .cornerRadius(8)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 8)
                                        .stroke(
                                            isSel
                                                ? Color(red: 0, green: 168/255, blue: 243/255)
                                                : Color(red: 1, green: 229/255, blue: 0).opacity(0.8),
                                            lineWidth: 1.3
                                        )
                                )
                        }
                        .buttonStyle(.plain)
                    }
                }

                HStack(spacing: 5) {
                    Button(action: { vm.adjustSelectedCodeDigit(delta: -1) }) {
                        Text("−")
                            .font(.system(size: 15, weight: .black, design: .rounded))
                            .foregroundColor(.white)
                            .frame(minWidth: 38, minHeight: 34)
                            .background(Color(red: 24/255, green: 7/255, blue: 9/255))
                            .overlay(Capsule().stroke(Color(red: 1, green: 30/255, blue: 30/255), lineWidth: 1.1))
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)

                    Button(action: {
                        vm.isEditingCode = true
                        vm.editDigitPos = (vm.editDigitPos + 1) % 3
                        vm.markUserActivity(isWriteAction: true)
                        WKInterfaceDevice.current().play(.click)
                    }) {
                        Text("\(vm.tr("DÍGITO", "DIGIT")) \(vm.editDigitPos + 1)/3")
                            .font(.system(size: 9, weight: .heavy, design: .rounded).monospacedDigit())
                            .foregroundColor(.white)
                            .lineLimit(1)
                            .minimumScaleFactor(0.65)
                            .frame(maxWidth: .infinity, minHeight: 34)
                            .background(Color(red: 11/255, green: 14/255, blue: 21/255))
                            .overlay(Capsule().stroke(Color(red: 71/255, green: 85/255, blue: 105/255), lineWidth: 1.1))
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)

                    Button(action: { vm.adjustSelectedCodeDigit(delta: 1) }) {
                        Text("+")
                            .font(.system(size: 15, weight: .black, design: .rounded))
                            .foregroundColor(.white)
                            .frame(minWidth: 38, minHeight: 34)
                            .background(Color(red: 6/255, green: 21/255, blue: 35/255))
                            .overlay(Capsule().stroke(Color(red: 0, green: 168/255, blue: 243/255), lineWidth: 1.1))
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }

                Button(action: { vm.commitPairingDigits() }) {
                    Text(
                        vm.isClaimingPairing
                            ? vm.tr("VINCULANDO", "LINKING")
                            : (vm.isEditingCode
                                ? vm.tr("VINCULAR CÓDIGO", "LINK CODE")
                                : (!vm.isCloudSynced && vm.linkRequestPublished
                                    ? vm.tr("NUEVO CÓDIGO", "NEW CODE")
                                    : (!vm.isCloudSynced
                                        ? vm.tr("VINCULAR CÓDIGO", "LINK CODE")
                                        : vm.tr("VINCULADO · RENOVAR", "SYNCED · REFRESH"))))
                    )
                    .font(.system(size: 9.5, weight: .black, design: .rounded))
                    .foregroundColor(.white)
                    .lineLimit(1)
                    .minimumScaleFactor(0.65)
                    .frame(maxWidth: .infinity, minHeight: 35)
                    .background(Color(red: 6/255, green: 21/255, blue: 35/255))
                    .overlay(
                        Capsule().stroke(
                            vm.isCloudSynced
                                ? Color(red: 1, green: 229/255, blue: 0)
                                : Color(red: 0, green: 168/255, blue: 243/255),
                            lineWidth: 1.2
                        )
                    )
                    .clipShape(Capsule())
                }
                .buttonStyle(.plain)
                .disabled(vm.isClaimingPairing)

                if vm.hasPairingCode || !vm.cloudSessionToken.isEmpty {
                    Button(action: { vm.unlinkCloudSession() }) {
                        Text(vm.tr("DESVINCULAR", "UNLINK"))
                            .font(.system(size: 9, weight: .heavy, design: .rounded))
                            .foregroundColor(.white)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                            .frame(maxWidth: .infinity, minHeight: 34)
                            .background(Color(red: 24/255, green: 7/255, blue: 9/255))
                            .overlay(
                                Capsule().stroke(Color(red: 1, green: 30/255, blue: 30/255).opacity(0.7), lineWidth: 1)
                            )
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 8)
            .padding(.bottom, 6)
        }
        .focusable(true)
        .digitalCrownRotation(
            $crownAccumulator,
            from: 0.0,
            through: 1000.0,
            by: 1.0,
            sensitivity: .medium,
            isContinuous: true,
            isHapticFeedbackEnabled: true
        )
        .onChange(of: crownAccumulator) { newValue in
            let step = Int(newValue.rounded())
            let rawDiff = step - lastCrownStep
            if rawDiff != 0 {
                lastCrownStep = step
                let normalizedDiff = abs(rawDiff) > 500
                    ? (rawDiff > 0 ? rawDiff - 1000 : rawDiff + 1000)
                    : rawDiff
                vm.adjustSelectedCodeDigit(delta: normalizedDiff > 0 ? 1 : -1)
            }
        }
    }
}
