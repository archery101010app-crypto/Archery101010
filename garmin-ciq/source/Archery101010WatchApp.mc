using Toybox.Application;
using Toybox.ActivityMonitor;
using Toybox.WatchUi;
using Toybox.Graphics;
using Toybox.Sensor;
using Toybox.Position;
using Toybox.Attention;
using Toybox.Communications;
using Toybox.Math;
using Toybox.System;
using Toybox.Timer;
using Toybox.Time;
using Toybox.Lang;

/**
 * ARCHERY 101010 — Connect IQ Watch App
 * 5 Screens synchronized in real time via 256-bit Cloud Session Token + Phone Bridge:
 *  - Screen 0: 4-Digit Counter (0 0 0 0) / Biomechanical Shot Analysis + Walked & Kcal
 *  - Screen 1: Full Scorepad (X, 10..1, M) + End Arrow Slots + BORRAR / SIG. TANDA (Touch + 5-Button Cursor)
 *  - Screen 2: Biometrics (Pedometer · Steps, Distance + Kcal + Optical HR)
 *  - Screen 3: Session Summary + 2-Step Confirmed Save & Reset
 *  - Screen 4: 6-Digit Ephemeral Cloud Pairing Handshake -> 256-bit Session Token
 */
class Archery101010WatchApp extends Application.AppBase {
    hidden var mView as Archery101010WatchView?;
    hidden var mPhoneMsgCallback as Lang.Method?;
    public var mGpsEnabled as Lang.Boolean = false;
    public var mIsAppActive as Lang.Boolean = true;

    function initialize() {
        AppBase.initialize();
    }

    function onStart(state) as Void {
        mIsAppActive = true;
        readBootDiagnostics();
        bootStage("A_START");
        if (!isBootSkipped("A_START") && (Communications has :registerForPhoneAppMessages)) {
            try {
                var cb = method(:onPhoneMessage);
                mPhoneMsgCallback = cb;
                Communications.registerForPhoneAppMessages(cb);
            } catch (ex) {}
        }
    }

    // =========================================================================
    // Self-Healing Boot Guard: Monkey C fatal VM errors (Unexpected Type, Symbol
    // Not Found, Out Of Memory, Permission Required...) cannot be caught by
    // try/catch. Each risky startup stage is recorded in Storage before running;
    // if the previous launch died mid-stage, that stage is skipped on next launch
    // and its code is shown on screen so the exact cause is visible on device.
    // =========================================================================
    hidden const BOOT_GUARD_VER = "2.204";
    public var mBootPrevStage as Lang.String = "";
    public var mBootSkips as Lang.String = ",";
    public var mBootOk as Lang.Boolean = false;
    public var mRuntimeStage as Lang.String = "";

    function readBootDiagnostics() as Void {
        if (!(Application has :Storage)) {
            return;
        }
        try {
            var ver = Application.Storage.getValue("bootGuardVer");
            var skips = Application.Storage.getValue("bootSafeSkips");
            if (ver instanceof Lang.String && ver.equals(BOOT_GUARD_VER) && skips instanceof Lang.String && skips.length() > 0) {
                mBootSkips = skips;
            } else {
                mBootSkips = ",";
            }
            var prev = Application.Storage.getValue("bootStage");
            if (ver instanceof Lang.String && ver.equals(BOOT_GUARD_VER) && prev instanceof Lang.String && prev.length() > 0 && !prev.equals("OK")) {
                mBootPrevStage = prev;
                if (mBootSkips.find("," + prev + ",") == null) {
                    mBootSkips = mBootSkips + prev + ",";
                }
            }
            var prevRt = Application.Storage.getValue("runtimeStage");
            if (ver instanceof Lang.String && ver.equals(BOOT_GUARD_VER) && prevRt instanceof Lang.String && prevRt.length() > 0 && !prevRt.equals("OK")) {
                mBootPrevStage = prevRt;
                if (mBootSkips.find("," + prevRt + ",") == null) {
                    mBootSkips = mBootSkips + prevRt + ",";
                }
            }
            Application.Storage.setValue("bootGuardVer", BOOT_GUARD_VER);
            Application.Storage.setValue("bootSafeSkips", mBootSkips);
            Application.Storage.setValue("runtimeStage", "OK");
        } catch (ex) {}
    }

    function runtimeStage(name as Lang.String) as Void {
        if (mRuntimeStage.equals(name)) {
            return;
        }
        mRuntimeStage = name;
        if (Application has :Storage) {
            try {
                Application.Storage.setValue("runtimeStage", name);
            } catch (ex) {}
        }
    }

    function clearRuntimeStage() as Void {
        if (mRuntimeStage.length() == 0) {
            return;
        }
        mRuntimeStage = "";
        if (Application has :Storage) {
            try {
                Application.Storage.setValue("runtimeStage", "OK");
            } catch (ex) {}
        }
    }

    function bootStage(name as Lang.String) as Void {
        if (mBootOk || !(Application has :Storage)) {
            return;
        }
        try {
            Application.Storage.setValue("bootStage", name);
        } catch (ex) {}
    }

    function markBootOk() as Void {
        if (mBootOk) {
            return;
        }
        mBootOk = true;
        if (Application has :Storage) {
            try {
                Application.Storage.setValue("bootStage", "OK");
            } catch (ex) {}
        }
    }

    function isBootSkipped(name as Lang.String) as Lang.Boolean {
        return mBootSkips.find("," + name + ",") != null;
    }

    function bootDiagLabel() as Lang.String {
        if (mBootSkips.length() <= 1) {
            return "";
        }
        var lbl = mBootSkips.substring(1, mBootSkips.length() - 1);
        return (lbl != null) ? lbl : "";
    }

    function enableHeartRateSensorSafe() as Void {
        if (!mIsAppActive) {
            return;
        }
        if (Sensor has :setEnabledSensors) {
            try {
                Sensor.setEnabledSensors([Sensor.SENSOR_HEARTRATE] as Lang.Array<Sensor.SensorType>);
            } catch (ex) {}
        }
    }

    function onActive(state) as Void {
        mIsAppActive = true;
        enableHeartRateSensorSafe();
        var view = mView;
        if (view != null) {
            try {
                view.ensureSensorTimerRunning();
                view.syncHighFreqAccelerometer();
                view.syncGpsTrackingState();
                WatchUi.requestUpdate();
            } catch (ex) {}
        }
    }

    function onInactive(state) as Void {
        mIsAppActive = false;
        var view = mView;
        if (view != null) {
            try {
                view.pauseSensorTimer();
                view.saveStateToStorage();
            } catch (ex) {}
        }
    }

    function setGpsLocationActive(enable as Lang.Boolean) as Void {
        if (!mIsAppActive) {
            return;
        }
        if (enable && !mGpsEnabled) {
            try {
                Position.enableLocationEvents(Position.LOCATION_CONTINUOUS, method(:onPosition));
                mGpsEnabled = true;
            } catch (ex) {
                mGpsEnabled = false;
            }
        } else if (!enable && mGpsEnabled) {
            try {
                Position.enableLocationEvents(Position.LOCATION_DISABLE, method(:onPosition));
            } catch (ex) {}
            mGpsEnabled = false;
        }
    }

    function onStop(state) as Void {
        setGpsLocationActive(false);
        mIsAppActive = false;
        if (Sensor has :setEnabledSensors) {
            try {
                Sensor.setEnabledSensors([] as Lang.Array<Sensor.SensorType>);
            } catch (ex) {}
        }
        if (Sensor has :unregisterSensorDataListener) {
            try {
                Sensor.unregisterSensorDataListener();
            } catch (ex) {}
        }
        mPhoneMsgCallback = null;
        var view = mView;
        if (view != null) {
            view.onAppStop();
        }
    }

    function onPosition(info as Position.Info) as Void {
        var view = mView;
        if (view != null) {
            view.updateGpsPosition(info);
        }
    }

    function onPhoneMessage(msg as Communications.PhoneAppMessage) as Void {
        var view = mView;
        if (view != null && msg != null && msg.data != null) {
            view.handleIncomingPhoneData(msg.data);
        }
    }

    function getInitialView() {
        bootStage("A_VIEW");
        var view = new Archery101010WatchView(self);
        mView = view;
        var delegate = new Archery101010WatchDelegate(view);
        return [ view, delegate ];
    }
}

class Archery101010WatchView extends WatchUi.View {
    private var mApp as Archery101010WatchApp;

    public var screenIdx as Lang.Number = 0; // 0: Cloud Link, 1: Counter, 2: Scorepad, 3: Biometrics, 4: Summary
    public var arrowsCount as Lang.Number = 0;
    public var totalScore as Lang.Number = 0;
    public var roundScoreMax as Lang.Number = 0;
    public var currentEnd as Lang.Number = 1;
    public var endsCount as Lang.Number = 12;
    public var arrowsPerEnd as Lang.Number = 6;
    public var distanceM as Lang.Number = 18;
    public var bowPoundageLbs as Lang.Number = 38;
    public var stepsCount as Lang.Number = 0;
    public var gpsDistanceM as Lang.Float = 0.0;
    public var distanceWalkedM as Lang.Number = 0;
    public var activeKcal as Lang.Number = 0;
    public var heartRateBpm as Lang.Number = 0;
    public var avgHeartRateBpm as Lang.Number = 0;
    public var maxHeartRateBpm as Lang.Number = 0;
    public var analysisMode as Lang.Boolean = false;
    public var autoDetectEnabled as Lang.Boolean = false;
    public var manualAnalysisRecording as Lang.Boolean = false;
    public var manualAnalysisStartTimerMs as Lang.Number = 0;
    public var lastAnalysisStabPct as Lang.Number = 0;
    public var bowTypeStr as Lang.String = "Barebow";
    public var bowWristStr as Lang.String = "LEFT";
    public var sensitivityLevel as Lang.Number = 1;
    public var selectedScoreIdx as Lang.Number = 0; // 0..11 keys, 12 BORRAR, 13 SIG. TANDA
    public var isPadCursorActive as Lang.Boolean = false;
    public var scoreLabels as Lang.Array<Lang.String> = ["X", "10", "9", "8", "7", "6", "5", "4", "3", "2", "1", "M"];
    public var currentEndArrows as Lang.Array<Lang.String> = [] as Lang.Array<Lang.String>;
    public var currentSessionId as Lang.String = "";

    // Locale, Regional Units & Hardware Capability state
    public var isSpanish as Lang.Boolean = false;
    public var isImperial as Lang.Boolean = false;
    public var isTouchScreen as Lang.Boolean = true;
    public var isLowRamDevice as Lang.Boolean = false;
    public var lastSavedFeedbackMs as Lang.Number = 0;

    // 2-Step Confirmation & Safety Guards (AUD-GAR-02, AUD-GAR-08)
    public var mConfirmFinishUntilMs as Lang.Number = 0;
    public var mConfirmResetUntilMs as Lang.Number = 0;
    public var mFinishWarnUntilMs as Lang.Number = 0;
    public var mConfirmExitUntilMs as Lang.Number = 0;

    // 3-Digit Watch-Initiated Pairing -> 256-Bit Session Token Handshake state (AUD-FB-01, AUD-GAR-05)
    public var pairingDigits as Lang.Array<Lang.Number> = [1, 0, 0];
    public var hasPairingCode as Lang.Boolean = false;
    public var pairingCode as Lang.String = "";
    public var mCloudSessionToken as Lang.String = "";
    public var mWatchDeviceId as Lang.String = "";
    public var mCloudErrorState as Lang.String = ""; // "", "NO_BLE", "EXPIRED", "INVALID"
    public var isCloudSynced as Lang.Boolean = false;
    public var mCloudSyncOk as Lang.Boolean = false;
    public var isBleConnected as Lang.Boolean = false;
    public var mRemoteGpsActive as Lang.Boolean = false;
    public var mLinkReqPublished as Lang.Boolean = false;
    public var mLinkReqPublishedMs as Lang.Number = 0;
    public var mLinkReqInFlight as Lang.Boolean = false;
    public var mLinkReqRetries as Lang.Number = 0;
    public var mPendingClaimCleanupCode as Lang.String = "";

    // Persistent Multi-Slot FIFO Offline Command Queue (AUD-GAR-01, max 24 entries)
    hidden const MAX_CMD_QUEUE_SIZE = 24;
    public var mPendingCmdQueue as Lang.Array<Lang.Dictionary> = [] as Lang.Array<Lang.Dictionary>;
    hidden var mCmdSeq as Lang.Number = 0;
    hidden var mPatchInFlight as Lang.Boolean = false;
    hidden var mPatchInFlightMs as Lang.Number = 0;
    hidden var mInFlightCmdId as Lang.String = "";
    hidden var mLatestEnqueuedCmdId as Lang.String = "";
    hidden var mAwaitingPhoneSync as Lang.Boolean = false;

    // GPS & Pedometer tracking state
    hidden var mStartElapsedDistM as Lang.Float? = null;
    hidden var mLastLat as Lang.Double? = null;
    hidden var mLastLon as Lang.Double? = null;
    hidden var mBaselineSteps as Lang.Number? = null;
    hidden var mLastObservedSteps as Lang.Number? = null;
    hidden var mHighFreqAccelActive as Lang.Boolean = false;
    hidden var mHasHardwareGyro as Lang.Boolean = false;

    // Scaled Analysis IMU Ring Buffer & Packed Accumulators (keeps Archery101010WatchView well under 210 CLASSDEF slots across CIQ 3-8)
    // mAnaRing: [0:t, 1:ax, 2:ay, 3:az, 4:pk, 5:gx, 6:gy, 7:gz]
    // mImuFloats: [0:lastAx, 1:lastAy, 2:lastAz, 3:prevRawMag, 4:sumAx, 5:sumAy, 6:sumAz, 7:sumGx, 8:sumGy, 9:sumGz, 10:curGxRad, 11:peakDevMg, 12:peakAx, 13:peakAy, 14:peakAz, 15:autoLinSum, 16:autoAxSum]
    hidden var mAnaSize as Lang.Number = 180;
    hidden var mAnaRing as Lang.Array? = null;
    hidden var mAnaIdx as Lang.Number = 0;
    hidden var mAnaCount as Lang.Number = 0;
    hidden var mLastAnaSampleMs as Lang.Number = 0;
    hidden var mImuFloats as Lang.Array<Lang.Float> = [0.0, 0.0, 1000.0, 1000.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, -1.0, 0.0, 0.0, 1000.0, 0.0, 0.0] as Lang.Array<Lang.Float>;
    hidden var mBoxCnt as Lang.Number = 0;
    hidden var mBoxPeakJerkMg as Lang.Float = 0.0;
    hidden var mBatchClockMs as Lang.Number = 0;
    hidden var mSettleScale as Lang.Float = 1.0;
    hidden var mAutoQuietMs as Lang.Number = 0;
    hidden var mAutoPendingMs as Lang.Number = 0;
    hidden var mAutoFollowCnt as Lang.Number = 0;
    hidden var mLastAutoShotMs as Lang.Number = 0;
    hidden var mLastStepTickMs as Lang.Number = 0;
    hidden var mCalZeroVec as Lang.Array<Lang.Number>? = null;
    hidden var mLastCalibrateZeroTs as Lang.Long = 0l;
    hidden var mLastRemoteStartTs as Lang.Long = 0l;
    hidden var mLastRemoteStopTs as Lang.Long = 0l;
    hidden var mLastConsumedStartTs as Lang.Long = 0l;
    hidden var mManualStartPhoneTs as Lang.Long = 0l;
    hidden var mManualStartFromWatch as Lang.Boolean = false;
    hidden var mManualBaselineSeeded as Lang.Boolean = false;
    hidden var mLastAnaReleaseTimer as Lang.Number = 0;
    hidden var mPendingAnaJob as Lang.Array<Lang.Number>? = null;

    // Adaptive Polling & Optical HR state
    hidden var mLastLocalActionMs as Lang.Number = 0;
    hidden var mLastActivityMs as Lang.Number = 0;
    hidden var mLastCloudPollMs as Lang.Number = 0;
    hidden var mLastRemoteStateSig as Lang.String = "";
    hidden var mLastBleStateSig as Lang.String = "";
    hidden var mLastTelemetryPushSteps as Lang.Number = 0;
    hidden var mHrSum as Lang.Number = 0;
    hidden var mHrSamples as Lang.Number = 0;
    hidden var mLastHrSampleMs as Lang.Number = 0;
    hidden var mLastHrPushMs as Lang.Number = 0;
    hidden var mSensorTimer as Timer.Timer? = null;

    // BrandLogo & Outfit Athletic Fonts: [0:BrandLogo, 1:Micro, 2:Label, 3:Value, 4:Hero]
    hidden var mBrandResourcesLoaded as Lang.Boolean = false;
    hidden var mUiAssets as Lang.Array = [null, null, null, null, null];

    // Packed layout hit-boxes: [0:screenW, 1:screenH, 2:padX, 3:padY, 4:keyW, 5:keyH, 6:keyGap, 7:actY, 8:actH, 9:ctaY, 10:ctaH, 11:pairSaveY, 12:pairSaveH]
    public var mLayoutBox as Lang.Array<Lang.Number> = [240, 240, 25, 55, 44, 37, 4, 180, 26, 152, 26, 149, 25] as Lang.Array<Lang.Number>;
    public var lastAnaRowY as Lang.Number = 118;
    public var lastAnaBtnH as Lang.Number = 36;

    hidden var mBootWindowUntilMs as Lang.Number = 0;
    hidden var mDrawStage as Lang.String = "U_FONT";

    function bootMark(name as Lang.String) as Void {
        if (isInBootWindow()) {
            mApp.bootStage(name);
        }
    }

    function initialize(app as Archery101010WatchApp) {
        View.initialize();
        mApp = app;
        var initNow = System.getTimer();
        mLastActivityMs = initNow;
        mLastCloudPollMs = initNow;
        mApp.bootStage("V_HW");
        if (!mApp.isBootSkipped("V_HW")) {
            detectHardwareAndMemoryProfile();
            refreshDeviceLocaleAndUnits();
        }
        mApp.bootStage("V_STORE");
        if (!mApp.isBootSkipped("V_STORE")) {
            loadStateFromStorage();
        }
        mApp.bootStage("V_DEVID");
        if (!mApp.isBootSkipped("V_DEVID")) {
            ensureWatchDeviceId();
        } else {
            mWatchDeviceId = "GARMIN-" + (System.getTimer() % 100000000).toString();
        }
        mApp.bootStage("V_STEPS");
        if (!mApp.isBootSkipped("V_STEPS")) {
            initStepBaseline();
        }
    }

    function onLayout(dc as Graphics.Dc) as Void {
        if (!mBrandResourcesLoaded) {
            mBrandResourcesLoaded = true;
            if (!mApp.isBootSkipped("L_RES") && !mApp.isBootSkipped("U_BODY")) {
                mApp.bootStage("L_RES");
                loadBrandResources();
            }
        }
    }

    function detectHardwareAndMemoryProfile() as Void {
        var isHighRamDevice = false;
        var isMedRamDevice = false;
        try {
            var stats = System.getSystemStats();
            if (stats != null && (stats has :totalMemory) && stats.totalMemory != null) {
                // Only <=105KB watches (96KB Instinct 2 series) disable 6-axis gyro; 128KB watches (FR245/FR55/Fenix5) get 25Hz + 6-axis
                isLowRamDevice = (stats.totalMemory <= 105000);
                isMedRamDevice = (stats.totalMemory <= 155000);
                isHighRamDevice = (stats.totalMemory >= 260000);
            }
        } catch (ex) {}
        var baseAnaSize = isLowRamDevice ? 180 : (isHighRamDevice ? 600 : 380);
        mAnaSize = (!isLowRamDevice && isMedRamDevice) ? 240 : baseAnaSize;
    }

    function ensureAnalysisBuffersAllocated() as Void {
        if (mAnaRing == null) {
            mAnaRing = [
                new [mAnaSize] as Lang.Array<Lang.Number>,
                new [mAnaSize] as Lang.Array<Lang.Float>,
                new [mAnaSize] as Lang.Array<Lang.Float>,
                new [mAnaSize] as Lang.Array<Lang.Float>,
                new [mAnaSize] as Lang.Array<Lang.Float>,
                isLowRamDevice ? null : (new [mAnaSize] as Lang.Array<Lang.Float>),
                isLowRamDevice ? null : (new [mAnaSize] as Lang.Array<Lang.Float>),
                isLowRamDevice ? null : (new [mAnaSize] as Lang.Array<Lang.Float>)
            ];
            mAnaIdx = 0;
            mAnaCount = 0;
        }
    }

    function releaseAnalysisBuffersIfLowRam() as Void {
        if (mAnaSize <= 245 && !analysisMode) {
            mAnaRing = null;
            mAnaIdx = 0;
            mAnaCount = 0;
        }
    }

    function ensureSensorTimerRunning() as Void {
        if (mSensorTimer == null) {
            try {
                var t = new Timer.Timer();
                t.start(method(:onSensorTick), 200, true);
                mSensorTimer = t;
            } catch (ex) {
                mSensorTimer = null;
            }
        }
    }

    function pauseSensorTimer() as Void {
        var t = mSensorTimer;
        if (t != null) {
            try {
                t.stop();
            } catch (ex) {}
            mSensorTimer = null;
        }
    }

    function onAppStop() as Void {
        pauseSensorTimer();
        mHighFreqAccelActive = false;
        mPendingAnaJob = null;
        releaseAnalysisBuffersIfLowRam();
        saveStateToStorage();
    }

    function onShow() as Void {
        if (!mApp.mBootOk) {
            mBootWindowUntilMs = System.getTimer() + 5000;
        }
        if (!mApp.isBootSkipped("V_HW")) {
            refreshDeviceLocaleAndUnits();
        }
        mApp.bootStage("S_HR");
        if (!mApp.isBootSkipped("S_HR")) {
            mApp.enableHeartRateSensorSafe();
        }
        mApp.bootStage("S_ACCEL");
        if (!mApp.isBootSkipped("S_ACCEL")) {
            syncHighFreqAccelerometer();
        }
        mApp.bootStage("S_GPS");
        if (!mApp.isBootSkipped("S_GPS")) {
            syncGpsTrackingState();
        }
        mApp.bootStage("S_TIMER");
        if (!mApp.isBootSkipped("S_TIMER")) {
            ensureSensorTimerRunning();
        }
        mApp.bootStage("S_CLOUD");
        if (!mApp.isBootSkipped("S_CLOUD")) {
            markUserActivity(false);
            if (hasPairingCode && isValidPairingCode(pairingCode) && !isCloudSynced) {
                pollFirestoreCloud();
            }
        }
        mApp.bootStage("U_WAIT");
        if (mApp.isBootSkipped("S_TIMER")) {
            // Without the sensor timer, close the boot window after the first frame
            mBootWindowUntilMs = System.getTimer();
        }
    }

    function isInBootWindow() as Lang.Boolean {
        return !mApp.mBootOk && mBootWindowUntilMs > 0;
    }

    function closeBootWindowIfElapsed(now as Lang.Number) as Void {
        if (!mApp.mBootOk && mBootWindowUntilMs > 0 && now >= mBootWindowUntilMs) {
            mApp.markBootOk();
        }
    }

    function onHide() as Void {
        pauseSensorTimer();
        saveStateToStorage();
    }

    function syncGpsTrackingState() as Void {
        var outdoorActive = mRemoteGpsActive || (distanceM >= 30 && (arrowsCount > 0 || currentSessionId.length() > 0));
        mApp.setGpsLocationActive(outdoorActive);
    }

    function getAdaptiveCloudPollIntervalMs(now as Lang.Number) as Lang.Number {
        if (now < mLastActivityMs) {
            mLastActivityMs = now;
        }
        if (analysisMode) {
            return manualAnalysisRecording ? 1200 : 1800;
        }
        var idleMs = now - mLastActivityMs;
        if (idleMs < 90000) {
            return 8000;
        } else if (idleMs < 300000) {
            return 20000;
        }
        return 45000;
    }

    function markUserActivity(isWriteAction as Lang.Boolean) as Void {
        var now = System.getTimer();
        mLastActivityMs = now;
        if (!isWriteAction && isValidSessionToken(mCloudSessionToken)) {
            var sinceLocalMs = (now >= mLastLocalActionMs) ? (now - mLastLocalActionMs) : 999999;
            if ((now < mLastCloudPollMs || (now - mLastCloudPollMs) >= 8000) && sinceLocalMs >= 1500) {
                mLastCloudPollMs = now;
                pollFirestoreCloud();
            }
        }
    }

    (:typecheck(false))
    function refreshDeviceLocaleAndUnits() as Void {
        try {
            var devSettings = System.getDeviceSettings();
            if (devSettings != null) {
                if (devSettings has :systemLanguage) {
                    isSpanish = (devSettings.systemLanguage == System.LANGUAGE_SPA);
                }
                if (devSettings has :distanceUnits) {
                    isImperial = (devSettings.distanceUnits == System.UNIT_STATUTE);
                }
                if (devSettings has :isTouchScreen) {
                    isTouchScreen = (devSettings.isTouchScreen == true);
                }
            }
        } catch (ex) {}
    }

    (:typecheck(false))
    function ensureWatchDeviceId() as Void {
        if (mWatchDeviceId.length() >= 4 && mWatchDeviceId.length() <= 80) {
            return;
        }
        var uid = "";
        try {
            var devSettings = System.getDeviceSettings();
            if (devSettings != null && (devSettings has :uniqueIdentifier) && devSettings.uniqueIdentifier != null) {
                uid = devSettings.uniqueIdentifier.toString();
            }
        } catch (ex) {}
        if (uid.length() > 64) {
            uid = uid.substring(0, 64);
        }
        if (uid.length() > 0) {
            mWatchDeviceId = "GARMIN-" + uid;
        } else {
            mWatchDeviceId = "GARMIN-" + Time.now().value().toString() + "-" + (System.getTimer() % 10000).toString();
        }
        if (Application has :Storage) {
            try {
                Application.Storage.setValue("watchDeviceId", mWatchDeviceId);
            } catch (ex) {}
        }
    }

    function tr(esStr as Lang.String, enStr as Lang.String) as Lang.String {
        return isSpanish ? esStr : enStr;
    }

    (:typecheck(false))
    function loadBrandResources() as Void {
        if (!mApp.isBootSkipped("U_LOGO")) {
            try {
                mUiAssets[0] = WatchUi.loadResource(Rez.Drawables.BrandLogo);
            } catch (ex) {
                mUiAssets[0] = null;
            }
        }
        if (mApp.isBootSkipped("U_FONT")) {
            return;
        }
        try { mUiAssets[1] = WatchUi.loadResource(Rez.Fonts.OutfitMicro); } catch (ex) { mUiAssets[1] = Graphics.FONT_XTINY; }
        try { mUiAssets[2] = WatchUi.loadResource(Rez.Fonts.OutfitLabel); } catch (ex) { mUiAssets[2] = Graphics.FONT_XTINY; }
        try { mUiAssets[3] = WatchUi.loadResource(Rez.Fonts.OutfitValue); } catch (ex) { mUiAssets[3] = Graphics.FONT_SMALL; }
        try { mUiAssets[4] = WatchUi.loadResource(Rez.Fonts.OutfitHero); } catch (ex) { mUiAssets[4] = Graphics.FONT_NUMBER_MEDIUM; }
    }

    function initStepBaseline() as Void {
        try {
            if (Toybox has :ActivityMonitor) {
                var monInfo = ActivityMonitor.getInfo();
                if (monInfo != null && (monInfo has :steps)) {
                    var rawSteps = monInfo.steps;
                    if (rawSteps != null) {
                        mLastObservedSteps = rawSteps;
                        if (stepsCount > 0 && rawSteps >= stepsCount) {
                            mBaselineSteps = rawSteps - stepsCount;
                        } else {
                            mBaselineSteps = rawSteps;
                        }
                    }
                }
            }
        } catch (ex) {}
    }

    function safeVibrate(profiles as Lang.Array<Attention.VibeProfile>) as Void {
        if (!mApp.mIsAppActive) {
            return;
        }
        if (Attention has :vibrate) {
            try {
                Attention.vibrate(profiles);
            } catch (ex) {}
        }
    }

    (:typecheck(false))
    function registerHighFreqAccelerometer() as Void {
        if (!mApp.mIsAppActive || mApp.isBootSkipped("P_ACCEL")) {
            return;
        }
        ensureAnalysisBuffersAllocated();
        if (mHighFreqAccelActive) {
            return;
        }
        if (Sensor has :registerSensorDataListener) {
            var maxHz = 25;
            if (Sensor has :getMaxSampleRateForSensorType) {
                try {
                    var mAcc = Sensor.getMaxSampleRateForSensorType(:accelerometer);
                    if (mAcc != null && mAcc >= 10) {
                        maxHz = mAcc;
                    }
                } catch (exAccMax) {}
            } else if (Sensor has :getMaxSampleRate) {
                try {
                    var mh = Sensor.getMaxSampleRate();
                    if (mh != null && mh >= 10) {
                        maxHz = mh;
                    }
                } catch (exMax) {}
            }
            var sampleHz = isLowRamDevice ? 15 : 25;
            if (sampleHz > maxHz) {
                sampleHz = maxHz;
            }
            if (sampleHz < 1) {
                sampleHz = 1;
            }

            if (!isLowRamDevice && (Sensor has :GyroscopeData) && !mApp.isBootSkipped("P_GYRO")) {
                var maxGyroHz = 0;
                if (Sensor has :getMaxSampleRateForSensorType) {
                    try {
                        var mg = Sensor.getMaxSampleRateForSensorType(:gyroscope);
                        if (mg != null && mg >= 10) {
                            maxGyroHz = mg;
                        }
                    } catch (exGMax) {}
                } else {
                    maxGyroHz = 52;
                }
                if (maxGyroHz >= 10) {
                    mApp.runtimeStage("P_GYRO");
                    var prefGHz = ((maxGyroHz % 26) == 0) ? 26 : ((sampleHz <= maxGyroHz) ? sampleHz : maxGyroHz);
                    var rawGyroRates = [prefGHz, 25, 26, 52, 50, 20] as Lang.Array<Lang.Number>;
                    for (var gr = 0; gr < rawGyroRates.size(); gr++) {
                        var gHz = rawGyroRates[gr];
                        if (gHz < 10 || gHz > maxGyroHz) {
                            continue;
                        }
                        if (gr > 0 && gHz == prefGHz) {
                            continue;
                        }
                        try {
                            var optsNativeGyro = {
                                :period => 1,
                                :accelerometer => {
                                    :enabled => true,
                                    :sampleRate => sampleHz
                                },
                                :gyroscope => {
                                    :enabled => true,
                                    :sampleRate => gHz
                                }
                            };
                            Sensor.registerSensorDataListener(method(:onAccelBatch), optsNativeGyro);
                            mHighFreqAccelActive = true;
                            mHasHardwareGyro = true;
                            return;
                        } catch (exGyro) {}
                    }
                    mApp.clearRuntimeStage();
                }
                mHasHardwareGyro = false;
            }
            mApp.runtimeStage("P_ACCEL");
            var accRates = (sampleHz != 15) ? ([sampleHz, 15] as Lang.Array<Lang.Number>) : ([sampleHz] as Lang.Array<Lang.Number>);
            for (var ar = 0; ar < accRates.size(); ar++) {
                try {
                    var opts = {
                        :period => 1,
                        :accelerometer => {
                            :enabled => true,
                            :sampleRate => accRates[ar]
                        }
                    };
                    Sensor.registerSensorDataListener(method(:onAccelBatch), opts);
                    mHighFreqAccelActive = true;
                    mHasHardwareGyro = false;
                    return;
                } catch (ex) {}
            }
            mApp.clearRuntimeStage();
            mHighFreqAccelActive = false;
            mHasHardwareGyro = false;
        }
    }

    (:typecheck(false))
    function unregisterHighFreqAccelerometer() as Void {
        if (!mApp.mIsAppActive) {
            return;
        }
        mApp.clearRuntimeStage();
        if (mHighFreqAccelActive && (Sensor has :unregisterSensorDataListener)) {
            try {
                Sensor.unregisterSensorDataListener();
            } catch (ex) {}
        }
        mHighFreqAccelActive = false;
        releaseAnalysisBuffersIfLowRam();
    }

    function syncHighFreqAccelerometer() as Void {
        if (analysisMode && (manualAnalysisRecording || autoDetectEnabled || mPendingAnaJob != null)) {
            registerHighFreqAccelerometer();
        } else {
            unregisterHighFreqAccelerometer();
        }
    }

    (:typecheck(false))
    function loadStateFromStorage() as Void {
        if (!(Application has :Storage)) {
            return;
        }
        try {
            var savedDevId = Application.Storage.getValue("watchDeviceId");
            if (savedDevId != null && savedDevId instanceof Lang.String && savedDevId.length() >= 4 && savedDevId.length() <= 80) {
                mWatchDeviceId = savedDevId;
            }
            var savedCode = Application.Storage.getValue("pairingCode");
            if (savedCode != null && savedCode instanceof Lang.String && $.isValidPairingCode(savedCode)) {
                pairingCode = savedCode;
                hasPairingCode = true;
                $.parsePairingDigitsIntoArray(savedCode, pairingDigits);
            }
            var savedTok = Application.Storage.getValue("cloudSessionToken");
            if (hasPairingCode && savedTok != null && savedTok instanceof Lang.String && $.isValidSessionToken(savedTok)) {
                mCloudSessionToken = savedTok;
            }
            var savedSeq = Application.Storage.getValue("cmdSeq");
            if (savedSeq != null && savedSeq instanceof Lang.Number && savedSeq >= 0) {
                mCmdSeq = savedSeq;
            }
            var savedLastId = Application.Storage.getValue("latestEnqueuedCmdId");
            if (savedLastId != null && savedLastId instanceof Lang.String) {
                mLatestEnqueuedCmdId = savedLastId;
            }
            var savedAwait = Application.Storage.getValue("awaitingPhoneSync");
            if (savedAwait != null && savedAwait instanceof Lang.Boolean) {
                mAwaitingPhoneSync = savedAwait;
            }
            var savedQueue = Application.Storage.getValue("pendingCmdQueue");
            if (savedQueue != null && savedQueue instanceof Lang.Array) {
                var restoredQ = [] as Lang.Array<Lang.Dictionary>;
                for (var qi = 0; qi < savedQueue.size() && restoredQ.size() < MAX_CMD_QUEUE_SIZE; qi++) {
                    var qItem = savedQueue[qi];
                    if (qItem != null && qItem instanceof Lang.Dictionary && qItem.hasKey("id") && qItem.hasKey("t")) {
                        restoredQ.add(qItem as Lang.Dictionary);
                    }
                }
                mPendingCmdQueue = restoredQ;
            }
            var sid = Application.Storage.getValue("currentSessionId");
            if (sid != null && sid instanceof Lang.String) {
                currentSessionId = sid;
            }
            var ac = Application.Storage.getValue("arrowsCount");
            if (ac != null && ac instanceof Lang.Number) { arrowsCount = ac; }
            var ts = Application.Storage.getValue("totalScore");
            if (ts != null && ts instanceof Lang.Number) { totalScore = ts; }
            var ce = Application.Storage.getValue("currentEnd");
            if (ce != null && ce instanceof Lang.Number && ce >= 1) { currentEnd = ce; }
            var dm = Application.Storage.getValue("distanceM");
            if (dm != null && dm instanceof Lang.Number && dm > 0) { distanceM = dm; }
            var sc = Application.Storage.getValue("stepsCount");
            if (sc != null && sc instanceof Lang.Number && sc >= 0) { stepsCount = sc; }
            var dw = Application.Storage.getValue("distanceWalkedM");
            if (dw != null && dw instanceof Lang.Number && dw >= 0) { distanceWalkedM = dw; }
            var sl = Application.Storage.getValue("sensitivityLevel");
            if (sl != null && sl instanceof Lang.Number) { sensitivityLevel = sl; }
            var ea = Application.Storage.getValue("currentEndArrows");
            if (ea != null && ea instanceof Lang.Array) {
                var cleanArr = [] as Lang.Array<Lang.String>;
                for (var i = 0; i < ea.size(); i++) {
                    if (ea[i] != null) {
                        cleanArr.add(ea[i].toString());
                    }
                }
                currentEndArrows = cleanArr;
            }
        } catch (ex) {}
    }

    (:typecheck(false))
    function saveQueueToStorage() as Void {
        if (!(Application has :Storage)) {
            return;
        }
        try {
            Application.Storage.setValue("pendingCmdQueue", mPendingCmdQueue);
            Application.Storage.setValue("cmdSeq", mCmdSeq);
            Application.Storage.setValue("latestEnqueuedCmdId", mLatestEnqueuedCmdId);
            Application.Storage.setValue("awaitingPhoneSync", mAwaitingPhoneSync);
        } catch (ex) {}
    }

    (:typecheck(false))
    function saveStateToStorage() as Void {
        if (!(Application has :Storage)) {
            return;
        }
        try {
            if (hasPairingCode && $.isValidPairingCode(pairingCode)) {
                Application.Storage.setValue("pairingCode", pairingCode);
            }
            Application.Storage.setValue("cloudSessionToken", mCloudSessionToken);
            if (mWatchDeviceId.length() > 0) {
                Application.Storage.setValue("watchDeviceId", mWatchDeviceId);
            }
            Application.Storage.setValue("currentSessionId", currentSessionId);
            Application.Storage.setValue("arrowsCount", arrowsCount);
            Application.Storage.setValue("totalScore", totalScore);
            Application.Storage.setValue("currentEnd", currentEnd);
            Application.Storage.setValue("distanceM", distanceM);
            Application.Storage.setValue("stepsCount", stepsCount);
            Application.Storage.setValue("distanceWalkedM", distanceWalkedM);
            Application.Storage.setValue("sensitivityLevel", sensitivityLevel);
            Application.Storage.setValue("currentEndArrows", currentEndArrows);
            saveQueueToStorage();
        } catch (ex) {}
    }

    function resetAllCounters(nextSessionId as Lang.String) as Void {
        currentSessionId = nextSessionId;
        arrowsCount = 0;
        totalScore = 0;
        roundScoreMax = 0;
        currentEnd = 1;
        currentEndArrows = [] as Lang.Array<Lang.String>;
        stepsCount = 0;
        mLastTelemetryPushSteps = 0;
        gpsDistanceM = 0.0;
        distanceWalkedM = 0;
        activeKcal = 0;
        avgHeartRateBpm = 0;
        maxHeartRateBpm = 0;
        mHrSum = 0;
        mHrSamples = 0;
        mStartElapsedDistM = null;
        mLastLat = null;
        mLastLon = null;
        mConfirmFinishUntilMs = 0;
        mConfirmResetUntilMs = 0;
        mConfirmExitUntilMs = 0;
        mManualStartFromWatch = false;
        mLastAnaReleaseTimer = 0;
        mPendingAnaJob = null;
        try {
            if (Toybox has :ActivityMonitor) {
                var monInfo = ActivityMonitor.getInfo();
                if (monInfo != null && (monInfo has :steps) && monInfo.steps != null) {
                    mBaselineSteps = monInfo.steps;
                    mLastObservedSteps = monInfo.steps;
                }
            }
        } catch (ex) {}
        syncGpsTrackingState();
        saveStateToStorage();
        WatchUi.requestUpdate();
    }

    (:typecheck(false))
    function processInertialSample25Hz(
        ax as Lang.Float,
        ay as Lang.Float,
        az as Lang.Float,
        gyRad as Lang.Float,
        gzRad as Lang.Float,
        dtMs as Lang.Number,
        now as Lang.Number
    ) as Void {
        var imuF = mImuFloats;
        imuF[0] = ax;
        imuF[1] = ay;
        imuF[2] = az;

        var rawMag = Math.sqrt(ax * ax + ay * ay + az * az).toFloat();
        var jerkMg = (rawMag - imuF[3]).abs();
        imuF[3] = rawMag;
        var linDevMg = (rawMag - 1000.0).abs();
        var curGx = imuF[10];
        var gyroMag = Math.sqrt(curGx * curGx + gyRad * gyRad + gzRad * gzRad).toFloat();

        // Hands-free 25Hz 4-stage AUTO shot detector (Raise -> Sustained Anchor -> Release Impulse -> 220ms Follow-Through)
        if (analysisMode && autoDetectEnabled && !manualAnalysisRecording) {
            var isWalking = (mLastStepTickMs > 0 && now >= mLastStepTickMs && (now - mLastStepTickMs) < 4800);
            if (isWalking) {
                mAutoQuietMs = 0;
                mAutoPendingMs = 0;
            } else if (mAutoPendingMs > 0) {
                var elapsed = now - mAutoPendingMs;
                if (elapsed >= 80 && elapsed <= 240) {
                    imuF[15] = imuF[15] + linDevMg;
                    imuF[16] = imuF[16] + ax.abs();
                    mAutoFollowCnt = mAutoFollowCnt + 1;
                }
                if (elapsed >= 220) {
                    var trigMs = mAutoPendingMs;
                    mAutoPendingMs = 0;
                    mAutoQuietMs = 0;
                    var followOk = (mAutoFollowCnt >= 2)
                        && ((imuF[15] / mAutoFollowCnt) <= 820.0)
                        && ((imuF[16] / mAutoFollowCnt) <= 820.0);
                    var sensCooldown = (sensitivityLevel == 2) ? 5000 : ((sensitivityLevel == 0) ? 7000 : 6000);
                    if (followOk && (mLastAutoShotMs == 0 || now < mLastAutoShotMs || (now - mLastAutoShotMs) >= sensCooldown)) {
                        mLastAutoShotMs = now;
                        safeVibrate([
                                new Attention.VibeProfile(70, 50),
                                new Attention.VibeProfile(0, 40),
                                new Attention.VibeProfile(85, 75)
                            ]);
                        mPendingAnaJob = [trigMs - 9500, now, 0, 1] as Lang.Array<Lang.Number>;
                    }
                }
            } else {
                var gNorm = (rawMag > 400.0) ? rawMag : 1000.0;
                var perpG = Math.sqrt(ay * ay + az * az).toFloat();
                var postureHoriz = ((ax.abs() / gNorm) <= 0.78) && (perpG >= 560.0);
                var sensScale = (sensitivityLevel == 2) ? 0.85 : ((sensitivityLevel == 0) ? 1.18 : 1.0);
                var stillReqMs = (sensitivityLevel == 2) ? 950 : ((sensitivityLevel == 0) ? 1350 : 1050);
                if (postureHoriz && linDevMg <= 135.0 && gyroMag <= 0.48) {
                    mAutoQuietMs = mAutoQuietMs + dtMs;
                    if (mAutoQuietMs > 15000) { mAutoQuietMs = 15000; }
                } else if (mAutoQuietMs >= stillReqMs) {
                    var minJerk = (bowTypeStr.equals("Compound") ? 290.0 : (bowTypeStr.equals("Recurve") ? 225.0 : 255.0)) * sensScale;
                    var minImpulse = (bowTypeStr.equals("Compound") ? 250.0 : (bowTypeStr.equals("Recurve") ? 195.0 : 220.0)) * sensScale;
                    if (jerkMg >= minJerk && (linDevMg + gyroMag * 110.0) >= minImpulse) {
                        mAutoPendingMs = now;
                        imuF[15] = 0.0;
                        imuF[16] = 0.0;
                        mAutoFollowCnt = 0;
                    } else if (!postureHoriz || linDevMg > 260.0) {
                        mAutoQuietMs = 0;
                    }
                } else {
                    mAutoQuietMs = 0;
                }
            }
        }

        // Monotonic 25Hz FIFO storage + peak linear shock preservation (zero beat-frequency merging!)
        if (analysisMode) {
            imuF[4] = imuF[4] + ax;
            imuF[5] = imuF[5] + ay;
            imuF[6] = imuF[6] + az;
            imuF[7] = imuF[7] + curGx;
            imuF[8] = imuF[8] + gyRad;
            imuF[9] = imuF[9] + gzRad;
            mBoxCnt = mBoxCnt + 1;
            if (jerkMg > mBoxPeakJerkMg) {
                mBoxPeakJerkMg = jerkMg;
            }
            if (linDevMg > imuF[11]) {
                imuF[11] = linDevMg;
                imuF[12] = ax;
                imuF[13] = ay;
                imuF[14] = az;
            }

            // On standard/high-RAM watches, pass every native <=30Hz (dtMs >= 32ms / 34ms gate) hardware sample 1:1 without jitter merging!
            var minCommitGapMs = isLowRamDevice ? 80 : 34;
            var shouldCommit = isLowRamDevice
                ? (now < mLastAnaSampleMs || (now - mLastAnaSampleMs) >= minCommitGapMs)
                : (dtMs >= 32 || now < mLastAnaSampleMs || (now - mLastAnaSampleMs) >= minCommitGapMs);
            if (shouldCommit) {
                ensureAnalysisBuffersAllocated();
                var ring = mAnaRing;
                if (ring != null && ring[0] != null && ring[1] != null && ring[2] != null && ring[3] != null && ring[4] != null && mBoxCnt > 0) {
                    var writeMs = now;
                    if (mLastAnaSampleMs > 0 && writeMs <= mLastAnaSampleMs && (mLastAnaSampleMs - writeMs) < 500) {
                        writeMs = mLastAnaSampleMs + 1;
                    }
                    mLastAnaSampleMs = writeMs;
                    ring[0][mAnaIdx] = writeMs;
                    if (mBoxCnt > 1 && imuF[11] > 56.0) {
                        ring[1][mAnaIdx] = imuF[12];
                        ring[2][mAnaIdx] = imuF[13];
                        ring[3][mAnaIdx] = imuF[14];
                    } else {
                        ring[1][mAnaIdx] = (imuF[4] / mBoxCnt).toFloat();
                        ring[2][mAnaIdx] = (imuF[5] / mBoxCnt).toFloat();
                        ring[3][mAnaIdx] = (imuF[6] / mBoxCnt).toFloat();
                    }
                    ring[4][mAnaIdx] = mBoxPeakJerkMg;
                    if (ring[5] != null && ring[6] != null && ring[7] != null) {
                        ring[5][mAnaIdx] = (imuF[7] / mBoxCnt).toFloat();
                        ring[6][mAnaIdx] = (imuF[8] / mBoxCnt).toFloat();
                        ring[7][mAnaIdx] = (imuF[9] / mBoxCnt).toFloat();
                    }
                    mAnaIdx = (mAnaIdx + 1) % mAnaSize;
                    if (mAnaCount < mAnaSize) {
                        mAnaCount = mAnaCount + 1;
                    }
                }
                imuF[4] = 0.0;
                imuF[5] = 0.0;
                imuF[6] = 0.0;
                imuF[7] = 0.0;
                imuF[8] = 0.0;
                imuF[9] = 0.0;
                mBoxCnt = 0;
                mBoxPeakJerkMg = 0.0;
                imuF[11] = -1.0;
            }
        }
    }

    function processAccelSampleMg(ax as Lang.Float, ay as Lang.Float, az as Lang.Float, now as Lang.Number) as Void {
        mImuFloats[10] = 0.0;
        processInertialSample25Hz(ax, ay, az, 0.0, 0.0, 100, now);
    }

    (:typecheck(false))
    function onAccelBatch(sensorData as Sensor.SensorData) as Void {
        try {
            if (sensorData == null || !(sensorData has :accelerometerData) || sensorData.accelerometerData == null) {
                return;
            }
            var acc = sensorData.accelerometerData;
            var xs = acc.x;
            var ys = acc.y;
            var zs = acc.z;
            if (xs == null || ys == null || zs == null) {
                return;
            }
            var gxs = null;
            var gys = null;
            var gzs = null;
            if (mHasHardwareGyro && (sensorData has :gyroscopeData) && sensorData.gyroscopeData != null) {
                var gyr = sensorData.gyroscopeData;
                gxs = gyr.x;
                gys = gyr.y;
                gzs = gyr.z;
            }
            var n = xs.size();
            if (ys.size() < n) { n = ys.size(); }
            if (zs.size() < n) { n = zs.size(); }
            if (n <= 0) {
                return;
            }
            mApp.clearRuntimeStage();
            var dtMs = (n > 1) ? (1000 / n) : 40;
            var wallTimer = System.getTimer();
            var batchSpanMs = n * dtMs;
            // Maintain continuous FIFO sample cadence anchored to System.getTimer() without +-20ms callback jitter
            if (mBatchClockMs <= 0 || (wallTimer - mBatchClockMs).abs() > 1400) {
                mBatchClockMs = wallTimer - batchSpanMs;
            }
            var batchStartMs = mBatchClockMs + dtMs;
            mBatchClockMs = mBatchClockMs + batchSpanMs;
            var driftMs = wallTimer - mBatchClockMs;
            if (driftMs > 40) {
                mBatchClockMs = mBatchClockMs + 8;
            } else if (driftMs < -40) {
                mBatchClockMs = mBatchClockMs - 8;
            }
            var nGx = (gxs != null) ? gxs.size() : 0;
            var nGy = (gys != null) ? gys.size() : 0;
            var nGz = (gzs != null) ? gzs.size() : 0;
            for (var i = 0; i < n; i++) {
                if (xs[i] == null || ys[i] == null || zs[i] == null) {
                    continue;
                }
                var sampleMs = batchStartMs + (i * dtMs);
                // Boxcar-average all native 26Hz/52Hz/104Hz gyro sub-samples across each 25Hz bin without aliasing,
                // and negate Connect IQ downward gravity (-1000 mg face-up) to canonical upward proper-acceleration (+1000 mg face-up)
                mImuFloats[10] = $.boxcarGyroRad(gxs, i, n, nGx);
                var gyRad = $.boxcarGyroRad(gys, i, n, nGy);
                var gzRad = $.boxcarGyroRad(gzs, i, n, nGz);
                processInertialSample25Hz(-xs[i].toFloat(), -ys[i].toFloat(), -zs[i].toFloat(), gyRad, gzRad, dtMs, sampleMs);
            }
        } catch (exBatch) {}
    }

    function onSensorTick() as Void {
        try {
        var now = System.getTimer();
        if (mPendingAnaJob != null) {
            var job = mPendingAnaJob;
            mPendingAnaJob = null;
            finalizeAnalysisWindow(job[0], job[1], job[2] != 0, job[3] != 0);
        }
        var inBoot = isInBootWindow();

        // Always update ActivityMonitor steps
        if (inBoot) { mApp.bootStage("T_STEPS"); }
        if (!mApp.isBootSkipped("T_STEPS") && !mApp.isBootSkipped("V_STEPS")) {
        try {
            if (Toybox has :ActivityMonitor) {
                var monInfo = ActivityMonitor.getInfo();
                if (monInfo != null && (monInfo has :steps)) {
                    var curMonSteps = monInfo.steps;
                    if (curMonSteps != null) {
                        var baseSteps = mBaselineSteps;
                        if (baseSteps == null || curMonSteps < baseSteps) {
                            baseSteps = curMonSteps;
                            mBaselineSteps = baseSteps;
                        }
                        var lastObs = mLastObservedSteps;
                        if (lastObs != null && curMonSteps > lastObs) {
                            mLastObservedSteps = curMonSteps;
                            mLastStepTickMs = now;
                            var deltaSteps = curMonSteps - baseSteps;
                            if (deltaSteps > stepsCount) {
                                stepsCount = deltaSteps;
                            }
                            recalculateMetrics();
                            if ((stepsCount - mLastTelemetryPushSteps) >= 3 && hasPairingCode && isValidPairingCode(pairingCode)) {
                                mLastTelemetryPushSteps = stepsCount;
                                sendTelemetryPing();
                            }
                            WatchUi.requestUpdate();
                        } else if (lastObs == null) {
                            mLastObservedSteps = curMonSteps;
                        }
                    }
                }
            }
        } catch (ex) {}
        }

        // Sample optical heart rate every ~2.0s
        if (inBoot) { mApp.bootStage("T_HR"); }
        if (!mApp.isBootSkipped("T_HR") && (now < mLastHrSampleMs || (now - mLastHrSampleMs) >= 2000)) {
            mLastHrSampleMs = now;
            try {
                var curHr = 0;
                var hrInfo = Sensor.getInfo();
                if (hrInfo != null && (hrInfo has :heartRate)) {
                    var hrVal = hrInfo.heartRate;
                    if (hrVal != null) {
                        curHr = hrVal.toNumber();
                    }
                }
                if (curHr >= 35 && curHr <= 240) {
                    var prevHr = heartRateBpm;
                    heartRateBpm = curHr;
                    mHrSum = mHrSum + curHr;
                    mHrSamples = mHrSamples + 1;
                    avgHeartRateBpm = (mHrSum / mHrSamples).toNumber();
                    if (curHr > maxHeartRateBpm) {
                        maxHeartRateBpm = curHr;
                    }
                    if (isValidSessionToken(mCloudSessionToken)) {
                        var hrDelta = (curHr - prevHr).abs();
                        if (mLastHrPushMs == 0 || now < mLastHrPushMs || (now - mLastHrPushMs) >= 6000 || (hrDelta >= 2 && (now - mLastHrPushMs) >= 2500)) {
                            mLastHrPushMs = now;
                            sendTelemetryPing();
                        }
                    }
                }
            } catch (ex) {}
        }

        // 3-Tier Adaptive Cloud Polling + Watch-Initiated 3-Digit Link Request Polling
        if (inBoot) { mApp.bootStage("T_POLL"); }
        if (!mApp.isBootSkipped("T_POLL")) {
            if (!isValidSessionToken(mCloudSessionToken)) {
                if (now < mLastCloudPollMs) {
                    mLastCloudPollMs = now;
                }
                if (!mLinkReqPublished && !mLinkReqInFlight) {
                    if (screenIdx == 0 && (mLastCloudPollMs == 0 || (now - mLastCloudPollMs) >= 3000)) {
                        mLastCloudPollMs = now;
                        publishWatchLinkRequest();
                    }
                } else if (mLinkReqPublished && !mLinkReqInFlight) {
                    var reqPollGap = (screenIdx == 0) ? 2500 : 5500;
                    if ((now - mLastCloudPollMs) >= reqPollGap) {
                        mLastCloudPollMs = now;
                        if (now >= mLinkReqPublishedMs && (now - mLinkReqPublishedMs) >= 780000) {
                            publishWatchLinkRequest();
                        } else {
                            pollWatchLinkRequest();
                        }
                    }
                }
            } else {
                if (now < mLastCloudPollMs) {
                    mLastCloudPollMs = now;
                }
                var pollIntervalMs = (mPendingCmdQueue.size() > 0) ? 700 : getAdaptiveCloudPollIntervalMs(now);
                var sinceLocalMs = (now >= mLastLocalActionMs) ? (now - mLastLocalActionMs) : 999999;
                if ((now - mLastCloudPollMs) >= pollIntervalMs && (mPendingCmdQueue.size() > 0 || manualAnalysisRecording || sinceLocalMs >= 1500)) {
                    mLastCloudPollMs = now;
                    pollFirestoreCloud();
                }
            }
        }

        // Fallback single-sample accel check when high-freq listener is unavailable during Analysis mode
        if (analysisMode && !mHighFreqAccelActive) {
            try {
                var info = Sensor.getInfo();
                if (info != null && (info has :accel)) {
                    var accelArr = info.accel;
                    if (accelArr != null && accelArr.size() >= 3 && accelArr[0] != null && accelArr[1] != null && accelArr[2] != null) {
                        processAccelSampleMg(
                            -accelArr[0].toFloat(),
                            -accelArr[1].toFloat(),
                            -accelArr[2].toFloat(),
                            now
                        );
                    }
                }
            } catch (ex) {}
        }
        if (analysisMode && manualAnalysisRecording) {
            if ((now - manualAnalysisStartTimerMs) >= 30000) {
                stopManualAnalysis(true);
            } else {
                WatchUi.requestUpdate();
            }
        }
        if (inBoot) {
            mApp.bootStage("T_DONE");
            closeBootWindowIfElapsed(now);
        }
        } catch (exTick) {}
    }

    (:typecheck(false))
    function handleIncomingPhoneData(data) as Void {
        try {
            if (data instanceof Lang.Dictionary) {
                isBleConnected = true;
                var bleAct = !(data.hasKey("sessionActive") && data["sessionActive"] == false);
                var bleSid = (data.hasKey("sessionId") && data["sessionId"] != null) ? data["sessionId"].toString() : currentSessionId;
                var bleArr = (data.hasKey("arrowsCount") && data["arrowsCount"] != null) ? data["arrowsCount"].toNumber() : arrowsCount;
                if (bleArr == null) { bleArr = arrowsCount; }
                var bleScore = (data.hasKey("totalScore") && data["totalScore"] != null) ? data["totalScore"].toNumber() : totalScore;
                if (bleScore == null) { bleScore = totalScore; }
                var bleEndRaw = (data.hasKey("currentEndIndex") && data["currentEndIndex"] != null) ? data["currentEndIndex"].toNumber() : null;
                var bleEnd = (bleEndRaw != null) ? (bleEndRaw + 1) : currentEnd;
                var nextBleSig = (bleAct ? "1|" : "0|") + bleSid + "|" + bleArr.toString() + "|" + bleScore.toString() + "|" + bleEnd.toString();
                if (mLastBleStateSig.length() == 0) {
                    mLastBleStateSig = nextBleSig;
                } else if (!nextBleSig.equals(mLastBleStateSig)) {
                    mLastBleStateSig = nextBleSig;
                    mLastActivityMs = System.getTimer();
                }

                if (data.hasKey("pairingCode") && data["pairingCode"] != null) {
                    var incCode = data["pairingCode"].toString();
                    if ($.isValidPairingCode(incCode)) {
                        pairingCode = incCode;
                        hasPairingCode = true;
                        $.parsePairingDigitsIntoArray(incCode, pairingDigits);
                    }
                }
                if (data.hasKey("sessionToken") && data["sessionToken"] != null) {
                    var incTok = data["sessionToken"].toString();
                    if ($.isValidSessionToken(incTok)) {
                        mCloudSessionToken = incTok;
                        isCloudSynced = true;
                        mCloudSyncOk = true;
                        mCloudErrorState = "";
                    }
                }

                if (!bleAct) {
                    if (mPendingCmdQueue.size() == 0) {
                        resetAllCounters("");
                    }
                    return;
                }
                if (bleSid.length() > 0 && currentSessionId.length() > 0 && !bleSid.equals(currentSessionId)) {
                    if (mPendingCmdQueue.size() == 0) {
                        resetAllCounters(bleSid);
                    }
                } else if (bleSid.length() > 0) {
                    currentSessionId = bleSid;
                }
                if (mPendingCmdQueue.size() == 0 && !mAwaitingPhoneSync) {
                    if (data.hasKey("arrowsCount") && data["arrowsCount"] != null) {
                        arrowsCount = bleArr;
                    }
                    if (data.hasKey("totalScore") && data["totalScore"] != null) {
                        totalScore = bleScore;
                    }
                    if (data.hasKey("currentEndIndex") && data["currentEndIndex"] != null) {
                        currentEnd = bleEnd;
                    }
                }
                if (data.hasKey("distanceM") && data["distanceM"] != null) {
                    var dmV = data["distanceM"].toNumber();
                    if (dmV != null && dmV > 0) { distanceM = dmV; }
                }
                if (data.hasKey("gpsActive")) {
                    mRemoteGpsActive = (data["gpsActive"] == true);
                }
                if (data.hasKey("arrowsPerEnd") && data["arrowsPerEnd"] != null) {
                    var apeV = data["arrowsPerEnd"].toNumber();
                    if (apeV != null && apeV > 0) { arrowsPerEnd = apeV; }
                }
                if (data.hasKey("endsCount") && data["endsCount"] != null) {
                    var ecV = data["endsCount"].toNumber();
                    if (ecV != null && ecV > 0) { endsCount = ecV; }
                }
                if (data.hasKey("distanceWalkedM") && data["distanceWalkedM"] != null) {
                    var incomingM = data["distanceWalkedM"].toNumber();
                    if (incomingM != null && incomingM > distanceWalkedM) {
                        distanceWalkedM = incomingM;
                    }
                }
                if (data.hasKey("activeKcal") && data["activeKcal"] != null) {
                    var kcV = data["activeKcal"].toNumber();
                    if (kcV != null && kcV >= 0) { activeKcal = kcV; }
                }
                if (data.hasKey("bowType") && data["bowType"] != null) {
                    var btV = data["bowType"].toString();
                    if (btV.length() > 0) { bowTypeStr = btV; }
                }
                if (data.hasKey("bowPoundageLbs") && data["bowPoundageLbs"] != null) {
                    var bpV = data["bowPoundageLbs"].toNumber();
                    if (bpV != null && bpV >= 10 && bpV <= 200) { bowPoundageLbs = bpV; }
                }
                if (data.hasKey("sensitivityLevel") && data["sensitivityLevel"] != null) {
                    var slV = data["sensitivityLevel"].toNumber();
                    if (slV != null) { sensitivityLevel = $.clampInt(slV, 0, 2); }
                }
                if (data.hasKey("type") && data["type"] != null) {
                    var msgType = data["type"].toString();
                    var cmdTs = 0l;
                    if (data.hasKey("ts") && data["ts"] != null) {
                        var parsedCmdTs = $.parsePositiveLongFromChars(data["ts"].toString(), 0);
                        if (parsedCmdTs != null) { cmdTs = parsedCmdTs; }
                    }
                    if (msgType.equals("ANALYSIS_MANUAL_START")) {
                        mManualBaselineSeeded = true;
                        autoDetectEnabled = false;
                        if (!analysisMode) {
                            analysisMode = true;
                            ensureAnalysisBuffersAllocated();
                        }
                        syncHighFreqAccelerometer();
                        if (cmdTs <= 0l || (cmdTs != mLastRemoteStartTs && cmdTs != mLastConsumedStartTs)) {
                            if (cmdTs > 0l) { mLastRemoteStartTs = cmdTs; }
                            startManualAnalysisWithPhoneTs(false, 120, cmdTs);
                        }
                        return;
                    } else if (msgType.equals("ANALYSIS_MANUAL_STOP")) {
                        mManualBaselineSeeded = true;
                        if (cmdTs <= 0l || cmdTs != mLastRemoteStopTs) {
                            if (cmdTs > 0l) { mLastRemoteStopTs = cmdTs; }
                            if (manualAnalysisRecording) {
                                stopManualAnalysisWithPhoneTs(false, 120, cmdTs);
                            } else if (cmdTs > 0l && mLastRemoteStartTs > 0l && cmdTs > mLastRemoteStartTs && mLastRemoteStartTs != mLastConsumedStartTs) {
                                emitLateManualWindowFromPhone(mLastRemoteStartTs, cmdTs, 120);
                            }
                        }
                        return;
                    } else if (msgType.equals("TOGGLE_AUTO_DETECT")) {
                        if (data.hasKey("enabled")) {
                            autoDetectEnabled = (data["enabled"] == true);
                            syncHighFreqAccelerometer();
                            saveStateToStorage();
                            WatchUi.requestUpdate();
                        }
                        return;
                    } else if (msgType.equals("ANALYSIS_CALIBRATE_ZERO")) {
                        if (cmdTs <= 0l || cmdTs != mLastCalibrateZeroTs) {
                            if (cmdTs > 0l) { mLastCalibrateZeroTs = cmdTs; }
                            captureGarminZeroVecAndSync();
                        }
                        return;
                    }
                }
                if (data.hasKey("autoDetectEnabled")) {
                    autoDetectEnabled = (data["autoDetectEnabled"] == true);
                }
                if (data.hasKey("analysisMode")) {
                    var nextAna = (data["analysisMode"] == true);
                    if (nextAna != analysisMode) {
                        analysisMode = nextAna;
                        if (analysisMode) {
                            mAutoQuietMs = 0;
                            mAutoPendingMs = 0;
                            mLastAutoShotMs = System.getTimer();
                            ensureAnalysisBuffersAllocated();
                            if (screenIdx == 0) {
                                screenIdx = 1;
                            }
                        } else {
                            manualAnalysisRecording = false;
                            manualAnalysisStartTimerMs = 0;
                            mManualStartPhoneTs = 0l;
                            mManualStartFromWatch = false;
                            mPendingAnaJob = null;
                        }
                    }
                }
                if (data.hasKey("analysisCalibrationJson") && data["analysisCalibrationJson"] != null) {
                    var bleUpdatedAt = 0l;
                    if (data.hasKey("updatedAt") && data["updatedAt"] != null) {
                        var pUpd = $.parsePositiveLongFromChars(data["updatedAt"].toString(), 0);
                        if (pUpd != null) { bleUpdatedAt = pUpd; }
                    } else if (data.hasKey("_ts") && data["_ts"] != null) {
                        var pTs = $.parsePositiveLongFromChars(data["_ts"].toString(), 0);
                        if (pTs != null) { bleUpdatedAt = pTs; }
                    }
                    applyCalibrationJsonString(data["analysisCalibrationJson"].toString(), System.getTimer(), 150, bleUpdatedAt);
                }
                syncHighFreqAccelerometer();
                syncGpsTrackingState();
                saveStateToStorage();
                WatchUi.requestUpdate();
            }
        } catch (ex) {}
    }

    function updateGpsPosition(info as Position.Info?) as Void {
        if (info == null) {
            return;
        }
        if (info has :elapsedDistance) {
            var rawElapsed = info.elapsedDistance as Lang.Number or Lang.Float or Null;
            if (rawElapsed != null) {
                var curElapsed = rawElapsed.toFloat();
                if (curElapsed > 0.0) {
                    var startEl = mStartElapsedDistM;
                    if (startEl == null || curElapsed < startEl) {
                        startEl = curElapsed;
                        mStartElapsedDistM = startEl;
                    }
                    var deltaM = curElapsed - startEl;
                    if (deltaM > gpsDistanceM) {
                        gpsDistanceM = deltaM;
                        recalculateMetrics();
                        WatchUi.requestUpdate();
                    }
                    return;
                }
            }
        }

        var acc = info.accuracy;
        var pos = info.position;
        if (acc != null && acc >= Position.QUALITY_POOR && pos != null) {
            var spdOk = true;
            if (info has :speed) {
                var rawSpd = info.speed;
                if (rawSpd != null) {
                    var spd = rawSpd.toFloat();
                    if (spd < 0.48 || spd > 5.8) {
                        spdOk = false;
                    }
                } else if (acc < Position.QUALITY_USABLE) {
                    spdOk = false;
                }
            } else if (acc < Position.QUALITY_USABLE) {
                spdOk = false;
            }
            var radians = pos.toRadians();
            var lat = radians[0].toDouble();
            var lon = radians[1].toDouble();
            var prevLat = mLastLat;
            var prevLon = mLastLon;
            if (prevLat != null && prevLon != null) {
                var R = 6371000.0;
                var dLat = lat - prevLat;
                var dLon = lon - prevLon;
                var a = Math.sin(dLat / 2.0) * Math.sin(dLat / 2.0) +
                        Math.cos(prevLat) * Math.cos(lat) * Math.sin(dLon / 2.0) * Math.sin(dLon / 2.0);
                var c = 2.0 * Math.atan2(Math.sqrt(a), Math.sqrt(1.0 - a));
                var stepM = (R * c).toFloat();
                if (stepM >= 4.2 && stepM <= 140.0) {
                    if (spdOk) {
                        gpsDistanceM = gpsDistanceM + stepM;
                        recalculateMetrics();
                        WatchUi.requestUpdate();
                    }
                    mLastLat = lat;
                    mLastLon = lon;
                }
            } else {
                mLastLat = lat;
                mLastLon = lon;
            }
        }
    }

    function incrementArrow(delta as Lang.Number, isAuto as Lang.Boolean) as Void {
        mLastLocalActionMs = System.getTimer();
        markUserActivity(true);
        arrowsCount = arrowsCount + delta;
        if (arrowsCount < 0) { arrowsCount = 0; }
        mAwaitingPhoneSync = true;
        safeVibrate([new Attention.VibeProfile(isAuto ? 85 : 55, isAuto ? 110 : 50)]);
        recalculateMetrics();
        syncGpsTrackingState();
        var evt = (delta >= 0) ? "INCREMENT_ARROW" : "DECREMENT_ARROW";
        enqueueWatchCommand(evt, isAuto ? "watch_auto" : "watch_manual", (delta >= 0) ? 1 : -1);
        saveStateToStorage();
        WatchUi.requestUpdate();
    }

    function recordScoreInput(val as Lang.String) as Void {
        mLastLocalActionMs = System.getTimer();
        markUserActivity(true);
        var pts = $.scorePointsForLabel(val);
        if (currentEndArrows.size() >= arrowsPerEnd) {
            currentEndArrows = [] as Lang.Array<Lang.String>;
            if (currentEnd < endsCount) {
                currentEnd = currentEnd + 1;
            }
        }
        currentEndArrows.add(val);
        totalScore = totalScore + pts;
        arrowsCount = arrowsCount + 1;
        mAwaitingPhoneSync = true;
        safeVibrate([new Attention.VibeProfile(65, 60)]);
        recalculateMetrics();
        syncGpsTrackingState();
        enqueueWatchCommand("SCORE_INPUT", val, 1);
        saveStateToStorage();
        WatchUi.requestUpdate();
    }

    function undoLastScore() as Void {
        if (currentEndArrows.size() <= 0) {
            markUserActivity(false);
            return;
        }
        mLastLocalActionMs = System.getTimer();
        markUserActivity(true);
        var lastIdx = currentEndArrows.size() - 1;
        var removed = currentEndArrows[lastIdx];
        currentEndArrows = currentEndArrows.slice(0, lastIdx) as Lang.Array<Lang.String>;
        var pts = $.scorePointsForLabel(removed);
        totalScore = (totalScore >= pts) ? (totalScore - pts) : 0;
        if (arrowsCount > 0) {
            arrowsCount = arrowsCount - 1;
        }
        mAwaitingPhoneSync = true;
        safeVibrate([new Attention.VibeProfile(50, 40)]);
        recalculateMetrics();
        enqueueWatchCommand("UNDO_ARROW", "", -1);
        saveStateToStorage();
        WatchUi.requestUpdate();
    }

    function advanceNextEnd() as Void {
        if (currentEndArrows.size() <= 0) {
            markUserActivity(false);
            return;
        }
        mLastLocalActionMs = System.getTimer();
        markUserActivity(true);
        currentEndArrows = [] as Lang.Array<Lang.String>;
        if (currentEnd < endsCount) {
            currentEnd = currentEnd + 1;
        }
        mAwaitingPhoneSync = true;
        safeVibrate([new Attention.VibeProfile(70, 60)]);
        enqueueWatchCommand("NEXT_END", "", 0);
        saveStateToStorage();
        WatchUi.requestUpdate();
    }

    function hasValidActiveLink() as Lang.Boolean {
        if (isBleConnected) {
            return true;
        }
        if (hasPairingCode && isValidPairingCode(pairingCode) && isValidSessionToken(mCloudSessionToken)
            && !mCloudErrorState.equals("EXPIRED") && !mCloudErrorState.equals("INVALID")) {
            return true;
        }
        return false;
    }

    function requestSafeFinishSession() as Void {
        var now = System.getTimer();
        markUserActivity(true);
        mConfirmResetUntilMs = 0;

        // AUD-GAR-02: Never wipe local arrows when unpaired or cloud session expired/invalid
        if (!hasValidActiveLink()) {
            mConfirmFinishUntilMs = 0;
            mFinishWarnUntilMs = now + 4200;
            safeVibrate([
                    new Attention.VibeProfile(80, 50),
                    new Attention.VibeProfile(0, 45),
                    new Attention.VibeProfile(80, 50)
                ]);
            WatchUi.requestUpdate();
            return;
        }

        // Step 1 of 2-step confirmation: arm for 5 seconds
        if (now >= mConfirmFinishUntilMs) {
            mConfirmFinishUntilMs = now + 5000;
            safeVibrate([new Attention.VibeProfile(55, 45)]);
            WatchUi.requestUpdate();
            return;
        }

        // Step 2 confirmed: enqueue persistent FINISH_SESSION_FROM_WATCH snapshot first, persist to Storage, then reset active counters
        mConfirmFinishUntilMs = 0;
        mLastLocalActionMs = now;
        safeVibrate([new Attention.VibeProfile(85, 110)]);
        lastSavedFeedbackMs = now + 3200;
        enqueueWatchCommand("FINISH_SESSION_FROM_WATCH", "", 0);
        saveQueueToStorage();
        resetAllCounters("");
        WatchUi.requestUpdate();
    }

    function requestSafeResetSession() as Void {
        var now = System.getTimer();
        markUserActivity(false);
        mConfirmFinishUntilMs = 0;

        if (arrowsCount > 0 && now >= mConfirmResetUntilMs) {
            mConfirmResetUntilMs = now + 5000;
            safeVibrate([new Attention.VibeProfile(55, 45)]);
            WatchUi.requestUpdate();
            return;
        }

        mConfirmResetUntilMs = 0;
        safeVibrate([new Attention.VibeProfile(55, 50)]);
        lastSavedFeedbackMs = 0;
        mAwaitingPhoneSync = false;
        resetAllCounters("");
        screenIdx = 0;
        WatchUi.requestUpdate();
    }

    function startManualAnalysis(notifyPhone as Lang.Boolean) as Void {
        startManualAnalysisWithLag(notifyPhone, 0);
    }

    function startManualAnalysisWithLag(notifyPhone as Lang.Boolean, lagMs as Lang.Number) as Void {
        startManualAnalysisWithPhoneTs(notifyPhone, lagMs, 0l);
    }

    function startManualAnalysisWithPhoneTs(notifyPhone as Lang.Boolean, lagMs as Lang.Number, phoneStartTs as Lang.Long) as Void {
        if (!analysisMode || manualAnalysisRecording) {
            return;
        }
        if (!notifyPhone && phoneStartTs > 0l && phoneStartTs == mLastConsumedStartTs) {
            return;
        }
        ensureAnalysisBuffersAllocated();
        manualAnalysisRecording = true;
        mAutoPendingMs = 0;
        mAutoQuietMs = 0;
        syncHighFreqAccelerometer();
        var nowT = System.getTimer();
        var safeLag = (lagMs > 0 && lagMs <= 12000) ? lagMs : 0;
        manualAnalysisStartTimerMs = nowT - safeLag;
        mManualStartFromWatch = notifyPhone;
        mManualStartPhoneTs = notifyPhone ? 0l : ((phoneStartTs > 0l) ? phoneStartTs : 0l);
        screenIdx = 1;
        mLastLocalActionMs = nowT;
        markUserActivity(true);
        safeVibrate([new Attention.VibeProfile(75, 70)]);
        if (notifyPhone) {
            enqueueWatchCommand("ANALYSIS_MANUAL_START", "", 0);
        }
        WatchUi.requestUpdate();
    }

    (:typecheck(false))
    function stopManualAnalysis(notifyPhone as Lang.Boolean) as Void {
        stopManualAnalysisWithLag(notifyPhone, 0);
    }

    (:typecheck(false))
    function stopManualAnalysisWithLag(notifyPhone as Lang.Boolean, lagMs as Lang.Number) as Void {
        stopManualAnalysisWithPhoneTs(notifyPhone, lagMs, 0l);
    }

    (:typecheck(false))
    function stopManualAnalysisWithPhoneTs(notifyPhone as Lang.Boolean, lagMs as Lang.Number, phoneStopTs as Lang.Long) as Void {
        if (!manualAnalysisRecording) {
            return;
        }
        var nowT = System.getTimer();
        var safeLag = (lagMs > 0 && lagMs <= 9000) ? lagMs : 0;
        var endTimer = nowT - safeLag;
        var startTimer = manualAnalysisStartTimerMs;
        var consumedPhoneStart = mManualStartPhoneTs;
        if (!mManualStartFromWatch && consumedPhoneStart > 0l && phoneStopTs > consumedPhoneStart) {
            var phoneDurMs = (phoneStopTs - consumedPhoneStart).toNumber();
            if (phoneDurMs < 550) {
                manualAnalysisRecording = false;
                manualAnalysisStartTimerMs = 0;
                mLastConsumedStartTs = consumedPhoneStart;
                mManualStartPhoneTs = 0l;
                mManualStartFromWatch = false;
                syncHighFreqAccelerometer();
                WatchUi.requestUpdate();
                return;
            }
            if (phoneDurMs <= 32000) {
                startTimer = endTimer - phoneDurMs;
            }
        }
        if (endTimer <= startTimer) {
            endTimer = nowT;
        }
        if ((endTimer - startTimer) < 550) {
            manualAnalysisRecording = false;
            manualAnalysisStartTimerMs = 0;
            if (consumedPhoneStart > 0l) {
                mLastConsumedStartTs = consumedPhoneStart;
            }
            mManualStartPhoneTs = 0l;
            mManualStartFromWatch = false;
            mLastLocalActionMs = nowT;
            syncHighFreqAccelerometer();
            if (notifyPhone) {
                enqueueWatchCommand("ANALYSIS_MANUAL_STOP", "", 0);
            }
            WatchUi.requestUpdate();
            return;
        }
        if (consumedPhoneStart > 0l) {
            mLastConsumedStartTs = consumedPhoneStart;
        }
        manualAnalysisRecording = false;
        manualAnalysisStartTimerMs = 0;
        mManualStartPhoneTs = 0l;
        mManualStartFromWatch = false;
        mLastLocalActionMs = nowT;
        markUserActivity(true);
        safeVibrate([
                new Attention.VibeProfile(70, 55),
                new Attention.VibeProfile(0, 45),
                new Attention.VibeProfile(90, 90)
            ]);
        mPendingAnaJob = [startTimer, endTimer, notifyPhone ? 1 : 0, 0] as Lang.Array<Lang.Number>;
        ensureSensorTimerRunning();
        WatchUi.requestUpdate();
    }

    (:typecheck(false))
    function emitLateManualWindowFromPhone(phoneStartTs as Lang.Long, phoneStopTs as Lang.Long, stopLagMs as Lang.Number) as Void {
        if (!analysisMode || manualAnalysisRecording || phoneStartTs <= 0l || phoneStopTs <= phoneStartTs) {
            return;
        }
        if (phoneStartTs == mLastConsumedStartTs) {
            return;
        }
        var durMs = (phoneStopTs - phoneStartTs).toNumber();
        mLastConsumedStartTs = phoneStartTs;
        if (durMs < 550 || durMs > 32000 || mAnaCount < 12 || mAnaRing == null) {
            return;
        }
        var nowT = System.getTimer();
        var safeLag = (stopLagMs > 0 && stopLagMs <= 9000) ? stopLagMs : 0;
        var endTimer = nowT - safeLag;
        var startTimer = endTimer - durMs;
        markUserActivity(true);
        safeVibrate([
                new Attention.VibeProfile(70, 55),
                new Attention.VibeProfile(0, 45),
                new Attention.VibeProfile(90, 90)
            ]);
        mPendingAnaJob = [startTimer, endTimer, 0, 0] as Lang.Array<Lang.Number>;
        ensureSensorTimerRunning();
    }

    (:typecheck(false))
    function emitAnalysisShotPayload(
        endTimer as Lang.Number,
        prepSec as Lang.Float,
        aimSec as Lang.Float,
        metrics as Lang.Array<Lang.Float>,
        faceRadiusCm as Lang.Float,
        pOut as Lang.String,
        aOut as Lang.String,
        rPair as Lang.String,
        sampleMeta as Lang.Array<Lang.Number>
    ) as Void {
        var stabPct = metrics[0].toNumber();
        var swayCm = metrics[1];
        var holdMoa = metrics[2];
        var ftPct = metrics[3].toNumber();
        var relJumpCm = metrics[4];
        var preBreakCm = metrics[5];
        var rdStr = (preBreakCm > faceRadiusCm * 0.16) ? "A" : ((ftPct < 72) ? "D" : "C");
        var senStr = (sampleMeta[0] > 0) ? "6AXIS" : "ACCEL";

        arrowsCount = arrowsCount + 1;
        mAwaitingPhoneSync = true;
        lastAnalysisStabPct = stabPct;
        var nowOffsetMs = System.getTimer() - endTimer;
        if (nowOffsetMs < 0 || nowOffsetMs > 30000) { nowOffsetMs = 0; }
        var epochMsStr = (Time.now().value().toLong() * 1000l - nowOffsetMs.toLong() + (endTimer % 1000)).toString();
        var hrPart = (heartRateBpm >= 35 && heartRateBpm <= 240) ? (",\"bpm\":" + heartRateBpm.toString()) : "";
        var safeBow = (bowTypeStr.length() > 30) ? bowTypeStr.substring(0, 30) : bowTypeStr;
        var shotJson =
            "{\"v\":1,\"id\":\"SHOT-" + epochMsStr + "-" + arrowsCount.toString() + "\"" +
            ",\"n\":" + arrowsCount.toString() +
            ",\"ts\":" + epochMsStr +
            ",\"d\":" + distanceM.toString() +
            ",\"bowType\":\"" + safeBow + "\"" +
            ",\"prepSec\":" + $.fmtTenths1(prepSec) +
            ",\"aimSec\":" + $.fmtTenths1(aimSec) +
            ",\"stab\":" + stabPct.toString() +
            ",\"swayCm\":" + $.fmtTenths1(swayCm) +
            ",\"moa\":" + $.fmtTenths1(holdMoa) +
            ",\"relCm\":" + $.fmtTenths1(relJumpCm) +
            ",\"brk\":" + $.fmtTenths1(preBreakCm) +
            ",\"ft\":" + ftPct.toString() +
            ",\"rd\":\"" + rdStr + "\"" +
            ",\"src\":\"CIQ\",\"sen\":\"" + senStr + "\",\"hz\":" + sampleMeta[1].toString() + ",\"sc\":" + sampleMeta[2].toString() +
            hrPart +
            ",\"p\":" + pOut +
            ",\"a\":" + aOut +
            ",\"r\":" + rPair + "}";

        if (shotJson.length() > 3400) {
            shotJson =
                "{\"v\":1,\"id\":\"SHOT-" + epochMsStr + "-" + arrowsCount.toString() + "\"" +
                ",\"n\":" + arrowsCount.toString() +
                ",\"ts\":" + epochMsStr +
                ",\"d\":" + distanceM.toString() +
                ",\"bowType\":\"" + safeBow + "\"" +
                ",\"prepSec\":" + $.fmtTenths1(prepSec) +
                ",\"aimSec\":" + $.fmtTenths1(aimSec) +
                ",\"stab\":" + stabPct.toString() +
                ",\"swayCm\":" + $.fmtTenths1(swayCm) +
                ",\"moa\":" + $.fmtTenths1(holdMoa) +
                ",\"relCm\":" + $.fmtTenths1(relJumpCm) +
                ",\"brk\":" + $.fmtTenths1(preBreakCm) +
                ",\"ft\":" + ftPct.toString() +
                ",\"rd\":\"" + rdStr + "\"" +
                ",\"src\":\"CIQ\",\"sen\":\"" + senStr + "\"" +
                hrPart +
                ",\"p\":[],\"a\":[],\"r\":" + rPair + "}";
        }

        enqueueWatchCommand("ANALYSIS_SHOT", shotJson, 1);
        saveStateToStorage();
        WatchUi.requestUpdate();
    }

    (:typecheck(false))
    function finalizeAnalysisWindow(
        startTimer as Lang.Number,
        endTimer as Lang.Number,
        notifyPhoneStopFallback as Lang.Boolean,
        isAutoShot as Lang.Boolean
    ) as Void {
        try {
            var ring = mAnaRing;
            if (ring == null || ring[0] == null || ring[1] == null || ring[2] == null || ring[3] == null) {
                if (notifyPhoneStopFallback) {
                    enqueueWatchCommand("ANALYSIS_MANUAL_STOP", "", 0);
                }
                syncHighFreqAccelerometer();
                WatchUi.requestUpdate();
                return;
            }

            if (!isAutoShot && (endTimer - startTimer) < 550) {
                if (notifyPhoneStopFallback) {
                    enqueueWatchCommand("ANALYSIS_MANUAL_STOP", "", 0);
                }
                syncHighFreqAccelerometer();
                WatchUi.requestUpdate();
                return;
            }

            var winStartTimer = startTimer;
            if (mLastAnaReleaseTimer > 0 && (endTimer - mLastAnaReleaseTimer) > 900 && (endTimer - mLastAnaReleaseTimer) < 30000) {
                var minCleanTimer = mLastAnaReleaseTimer + 450;
                if (minCleanTimer > winStartTimer && (endTimer - minCleanTimer) >= 650) {
                    winStartTimer = minCleanTimer;
                }
            }

            var winData = $.extractDecimatedWindowArrays(
                ring,
                [mAnaCount, mAnaIdx, mAnaSize, winStartTimer, endTimer] as Lang.Array<Lang.Number>
            );
            if (winData == null) {
                if (notifyPhoneStopFallback) {
                    enqueueWatchCommand("ANALYSIS_MANUAL_STOP", "", 0);
                }
                syncHighFreqAccelerometer();
                WatchUi.requestUpdate();
                return;
            }

            var imu = [winData[0], winData[1], winData[2], winData[3], winData[4], winData[5]];
            var tsArr = winData[7] as Lang.Array<Lang.Number>;
            var count = winData[8] as Lang.Number;
            var effCount = $.findReleaseEffectiveCount(imu, winData[6] as Lang.Array<Lang.Float>, tsArr, count, isAutoShot ? (startTimer + 9485) : 0, mCalZeroVec, bowTypeStr);
            winData[6] = null;
            var releaseTimer = (effCount < count) ? tsArr[effCount] : tsArr[effCount - 1];
            mLastAnaReleaseTimer = releaseTimer;
            var faceRadiusCm = (distanceM <= 20) ? 20.0 : ((distanceM <= 26) ? 30.0 : ((distanceM <= 36) ? 40.0 : ((distanceM <= 55 && bowTypeStr.equals("Compound")) ? 40.0 : 61.0)));
            var distCm = (distanceM * 100.0 > 1000.0) ? (distanceM * 100.0) : 1000.0;

            var geom = [faceRadiusCm, distCm] as Lang.Array<Lang.Float>;
            var outBufs = [
                new [effCount] as Lang.Array<Lang.Float>,
                new [effCount] as Lang.Array<Lang.Float>,
                new [effCount] as Lang.Array<Lang.Float>,
                new [effCount] as Lang.Array<Lang.Float>
            ];
            var refVec = $.projectAimingTrajectory(imu, tsArr, effCount, geom, outBufs, mCalZeroVec, mHasHardwareGyro && !isLowRamDevice, bowWristStr);
            var idxPair = $.findSettleAndPrepIndices(
                [outBufs[0], outBufs[1], outBufs[2], imu[3], imu[4], imu[5], imu[0], imu[1], imu[2], outBufs[3]],
                tsArr,
                effCount,
                faceRadiusCm,
                isAutoShot,
                refVec,
                mSettleScale,
                mCalZeroVec
            );
            var prepStartIdx = idxPair[0];
            var settleIdx = idxPair[1];

            var prepSec = ((tsArr[settleIdx] - tsArr[prepStartIdx]).toFloat() / 1000.0);
            if (prepSec < 0.4) { prepSec = 0.4; }
            if (prepSec > (isAutoShot ? 6.5 : 10.0)) { prepSec = isAutoShot ? 6.5 : 10.0; }
            var aimSec = ((releaseTimer - tsArr[settleIdx]).toFloat() / 1000.0);
            if (aimSec < 0.5) { aimSec = 0.5; }
            if (aimSec > (isAutoShot ? 14.0 : 24.0)) { aimSec = isAutoShot ? 14.0 : 24.0; }

            var metrics = $.computeAimAndFollowMetrics(
                [outBufs[0], outBufs[1], imu[0], imu[1], imu[2]],
                tsArr,
                [settleIdx, effCount, count, releaseTimer] as Lang.Array<Lang.Number>,
                refVec,
                geom,
                ring,
                [mAnaCount, mAnaIdx, mAnaSize] as Lang.Array<Lang.Number>
            );
            var nxArr = outBufs[0] as Lang.Array<Lang.Float>;
            var nyArr = outBufs[1] as Lang.Array<Lang.Float>;
            var pOut = $.buildSampledPolylineJson(nxArr, nyArr, prepStartIdx, settleIdx - prepStartIdx, 10, effCount);
            var aOut = $.buildSampledPolylineJson(nxArr, nyArr, settleIdx, (effCount - 1) - settleIdx, 22, effCount);
            var rPair = "[" + $.fmtMilli3(nxArr[effCount - 1]) + "," + $.fmtMilli3(nyArr[effCount - 1]) + "]";
            var estHz = (effCount > 1 && (tsArr[effCount - 1] - tsArr[0]) >= 40)
                ? (((effCount - 1) * 1000) / (tsArr[effCount - 1] - tsArr[0]))
                : (isLowRamDevice ? 12 : 25);
            emitAnalysisShotPayload(
                releaseTimer,
                prepSec,
                aimSec,
                metrics,
                faceRadiusCm,
                pOut,
                aOut,
                rPair,
                [(refVec[3] > 0.5) ? 1 : 0, estHz, effCount] as Lang.Array<Lang.Number>
            );
            syncHighFreqAccelerometer();
        } catch (exFin) {
            syncHighFreqAccelerometer();
            WatchUi.requestUpdate();
        }
    }

    function toggleManualAnalysisFromHardware() as Void {
        if (manualAnalysisRecording) {
            stopManualAnalysis(true);
        } else {
            startManualAnalysis(true);
        }
    }

    function recalculateMetrics() as Void {
        var distM = gpsDistanceM;
        if (stepsCount > 0) {
            var stepMeters = (stepsCount * 0.78).toFloat();
            if (stepMeters > distM) {
                distM = stepMeters;
            }
        }
        var distInt = distM.toNumber();
        if (distInt > distanceWalkedM) {
            distanceWalkedM = distInt;
        }

        var kcalPerArrow = 0.56 + (bowPoundageLbs * 0.0165);
        var bowKcal = arrowsCount * kcalPerArrow;
        var walkKcal = (distanceWalkedM / 1000.0) * 72.0 * 0.78;
        activeKcal = (bowKcal + walkKcal).toNumber();
    }

    // =========================================================================
    // Persistent FIFO Command Queue + BLE Companion + 256-Bit Cloud Sync Engine
    // =========================================================================

    (:typecheck(false))
    function sendBleCompanionMessage(eventType as Lang.String, extra as Lang.String) as Void {
        if (!isBleConnected && $.isValidSessionToken(mCloudSessionToken)) {
            return;
        }
        if (Communications has :transmit) {
            try {
                var payload = {
                    "type" => eventType,
                    "arrowsCount" => arrowsCount,
                    "totalScore" => totalScore,
                    "stepsCount" => stepsCount,
                    "distanceWalkedM" => distanceWalkedM,
                    "activeKcal" => activeKcal,
                    "sensitivityLevel" => sensitivityLevel
                };
                if (extra.length() > 0 && eventType.equals("SCORE_INPUT")) {
                    payload["value"] = extra;
                } else if (extra.length() > 0 && (eventType.equals("ANALYSIS_SHOT") || eventType.equals("ANALYSIS_ZERO_VECTOR"))) {
                    payload["analysisShotJson"] = extra;
                    if (heartRateBpm >= 35) {
                        payload["heartRateBpm"] = heartRateBpm;
                    }
                }
                Communications.transmit(payload, null, new CommListener(self));
            } catch (ex) {}
        }
    }

    (:typecheck(false))
    function enqueueWatchCommand(eventType as Lang.String, valStr as Lang.String, delta as Lang.Number) as Void {
        mCmdSeq = mCmdSeq + 1;
        if (mCmdSeq > 999999999) {
            mCmdSeq = 1;
        }
        var epochMsStr = (Time.now().value().toLong() * 1000l + (System.getTimer() % 1000)).toString();
        var cmdId = "gciq-" + epochMsStr + "-" + mCmdSeq.toString();

        var safeVal = valStr;
        if (eventType.equals("ANALYSIS_SHOT") && safeVal.length() > 3500) {
            safeVal = safeVal.substring(0, 3500);
        }

        var item = {
            "id" => cmdId,
            "seq" => mCmdSeq,
            "ts" => epochMsStr,
            "t" => eventType,
            "v" => safeVal,
            "d" => $.clampInt(delta, -20, 20),
            "sc" => $.clampInt(totalScore, 0, 100000),
            "st" => $.clampInt(stepsCount, 0, 1000000),
            "dm" => $.clampInt(distanceWalkedM, 0, 1000000),
            "kc" => $.clampInt(activeKcal, 0, 100000),
            "hr" => $.clampInt(heartRateBpm, 0, 260),
            "ahr" => $.clampInt(avgHeartRateBpm, 0, 260),
            "mhr" => $.clampInt(maxHeartRateBpm, 0, 260)
        };

        if (mPendingCmdQueue.size() >= MAX_CMD_QUEUE_SIZE) {
            // Drop oldest entry only at bounded cap (24 slots) to preserve heap headroom on 96KB watches
            mPendingCmdQueue = mPendingCmdQueue.slice(1, mPendingCmdQueue.size()) as Lang.Array<Lang.Dictionary>;
        }
        mPendingCmdQueue.add(item);
        mLatestEnqueuedCmdId = cmdId;
        saveQueueToStorage();

        sendBleCompanionMessage(eventType, safeVal);
        flushNextQueuedCommand();
    }

    (:typecheck(false))
    function sendTelemetryPing() as Void {
        sendBleCompanionMessage("SYNC_TELEMETRY_FROM_WATCH", "");
        if (!$.isValidSessionToken(mCloudSessionToken)) {
            return;
        }
        if (mPendingCmdQueue.size() > 0) {
            flushNextQueuedCommand();
            return;
        }
        var now = System.getTimer();
        if (mPatchInFlight && now >= mPatchInFlightMs && (now - mPatchInFlightMs) < 12000) {
            return;
        }
        // Space consecutive Cloud command writes >= 650ms apart so Firestore onSnapshot never coalesces queued shots
        if (!mPatchInFlight && mPatchInFlightMs > 0 && now >= mPatchInFlightMs && (now - mPatchInFlightMs) < 650) {
            return;
        }
        mCmdSeq = mCmdSeq + 1;
        if (mCmdSeq > 999999999) {
            mCmdSeq = 1;
        }
        var epochMsStr = (Time.now().value().toLong() * 1000l + (now % 1000)).toString();
        var cmdId = "gciq-hb-" + epochMsStr + "-" + mCmdSeq.toString();
        var cmdFields = {
            "type" => { "stringValue" => "SYNC_TELEMETRY_FROM_WATCH" },
            "cmdId" => { "stringValue" => cmdId },
            "_cmdId" => { "stringValue" => cmdId },
            "_ts" => { "integerValue" => epochMsStr },
            "stepsCount" => { "integerValue" => $.clampInt(stepsCount, 0, 1000000).toString() },
            "distanceWalkedM" => { "integerValue" => $.clampInt(distanceWalkedM, 0, 1000000).toString() },
            "activeKcal" => { "integerValue" => $.clampInt(activeKcal, 0, 100000).toString() }
        };
        if (heartRateBpm >= 35 && heartRateBpm <= 240) {
            cmdFields["heartRateBpm"] = { "integerValue" => heartRateBpm.toString() };
        }
        if (avgHeartRateBpm >= 35 && avgHeartRateBpm <= 240) {
            cmdFields["avgHeartRateBpm"] = { "integerValue" => avgHeartRateBpm.toString() };
        }
        if (maxHeartRateBpm >= 35 && maxHeartRateBpm <= 240) {
            cmdFields["maxHeartRateBpm"] = { "integerValue" => maxHeartRateBpm.toString() };
        }

        var docFields = buildTelemetryDocFields(
            cmdFields,
            cmdId,
            mCmdSeq,
            stepsCount,
            distanceWalkedM,
            activeKcal,
            heartRateBpm,
            avgHeartRateBpm,
            maxHeartRateBpm
        );
        mPatchInFlight = true;
        mPatchInFlightMs = now;
        mInFlightCmdId = "";
        sendCloudPatch(docFields);
    }

    (:typecheck(false))
    function buildTelemetryDocFields(
        cmdFields as Lang.Dictionary,
        cmdId as Lang.String,
        seqNum as Lang.Number,
        stVal as Lang.Number,
        dmVal as Lang.Number,
        kcVal as Lang.Number,
        hrVal as Lang.Number,
        ahrVal as Lang.Number,
        mhrVal as Lang.Number
    ) as Lang.Dictionary {
        ensureWatchDeviceId();
        var hbEpochMsStr = (Time.now().value().toLong() * 1000l).toString();
        var updEpochMsStr = (Time.now().value().toLong() * 1000l + (System.getTimer() % 1000)).toString();
        var docFields = {
            "lastWatchCmd" => { "mapValue" => { "fields" => cmdFields } },
            "lastWatchCmdId" => { "stringValue" => cmdId },
            "lastWatchCmdSeq" => { "integerValue" => $.clampInt(seqNum, 0, 999999999).toString() },
            "watchStepsCount" => { "integerValue" => $.clampInt(stVal, 0, 1000000).toString() },
            "watchDistanceM" => { "integerValue" => $.clampInt(dmVal, 0, 1000000).toString() },
            "watchCaloriesKcal" => { "integerValue" => $.clampInt(kcVal, 0, 100000).toString() },
            "watchSource" => { "stringValue" => "GARMIN_CIQ" },
            "watchDeviceId" => { "stringValue" => mWatchDeviceId },
            "watchHeartbeatAt" => { "integerValue" => hbEpochMsStr },
            "updatedAt" => { "integerValue" => updEpochMsStr }
        };
        if (hrVal >= 35 && hrVal <= 240) {
            docFields["watchHeartRateBpm"] = { "integerValue" => hrVal.toString() };
        }
        if (ahrVal >= 35 && ahrVal <= 240) {
            docFields["watchAvgHeartRateBpm"] = { "integerValue" => ahrVal.toString() };
        }
        if (mhrVal >= 35 && mhrVal <= 240) {
            docFields["watchMaxHeartRateBpm"] = { "integerValue" => mhrVal.toString() };
        }
        var zVec = mCalZeroVec;
        if (zVec != null && zVec.size() == 3) {
            docFields["zeroGravityVec"] = {
                "arrayValue" => {
                    "values" => [
                        { "integerValue" => $.clampInt(zVec[0], -100000, 100000).toString() },
                        { "integerValue" => $.clampInt(zVec[1], -100000, 100000).toString() },
                        { "integerValue" => $.clampInt(zVec[2], -100000, 100000).toString() }
                    ]
                }
            };
        }
        return docFields;
    }

    (:typecheck(false))
    function flushNextQueuedCommand() as Void {
        if (mPendingCmdQueue.size() == 0) {
            return;
        }
        if (!$.isValidSessionToken(mCloudSessionToken)) {
            return;
        }
        var now = System.getTimer();
        if (mPatchInFlight && now >= mPatchInFlightMs && (now - mPatchInFlightMs) < 12000) {
            return;
        }
        // Space consecutive Cloud command writes >= 650ms apart so Firestore onSnapshot never coalesces queued shots
        if (!mPatchInFlight && mPatchInFlightMs > 0 && now >= mPatchInFlightMs && (now - mPatchInFlightMs) < 650) {
            return;
        }

        var head = mPendingCmdQueue[0];
        if (head == null || !(head instanceof Lang.Dictionary) || !head.hasKey("id") || head["id"] == null || !head.hasKey("t") || head["t"] == null) {
            mPendingCmdQueue = (mPendingCmdQueue.size() > 1)
                ? (mPendingCmdQueue.slice(1, mPendingCmdQueue.size()) as Lang.Array<Lang.Dictionary>)
                : ([] as Lang.Array<Lang.Dictionary>);
            saveQueueToStorage();
            return;
        }
        var cmdId = head["id"].toString();
        var seqNumRaw = (head.hasKey("seq") && head["seq"] != null) ? head["seq"].toNumber() : mCmdSeq;
        var seqNum = (seqNumRaw != null) ? seqNumRaw : mCmdSeq;
        var tsStr = (head.hasKey("ts") && head["ts"] != null) ? head["ts"].toString() : (Time.now().value().toLong() * 1000l).toString();
        var evtType = head["t"].toString();
        var valStr = (head.hasKey("v") && head["v"] != null) ? head["v"].toString() : "";
        var deltaNum = (head.hasKey("d") && head["d"] != null) ? head["d"].toNumber() : 0;
        if (deltaNum == null) { deltaNum = 0; }
        var scNum = (head.hasKey("sc") && head["sc"] != null) ? head["sc"].toNumber() : totalScore;
        if (scNum == null) { scNum = totalScore; }

        var isFinishSnap = evtType.equals("FINISH_SESSION_FROM_WATCH");
        var stNum = (isFinishSnap && head.hasKey("st") && head["st"] != null) ? head["st"].toNumber() : stepsCount;
        if (stNum == null) { stNum = stepsCount; }
        var dmNum = (isFinishSnap && head.hasKey("dm") && head["dm"] != null) ? head["dm"].toNumber() : distanceWalkedM;
        if (dmNum == null) { dmNum = distanceWalkedM; }
        var kcNum = (isFinishSnap && head.hasKey("kc") && head["kc"] != null) ? head["kc"].toNumber() : activeKcal;
        if (kcNum == null) { kcNum = activeKcal; }
        var hrNum = (head.hasKey("hr") && head["hr"] != null) ? head["hr"].toNumber() : heartRateBpm;
        if (hrNum == null) { hrNum = heartRateBpm; }
        var ahrNum = (head.hasKey("ahr") && head["ahr"] != null) ? head["ahr"].toNumber() : avgHeartRateBpm;
        if (ahrNum == null) { ahrNum = avgHeartRateBpm; }
        var mhrNum = (head.hasKey("mhr") && head["mhr"] != null) ? head["mhr"].toNumber() : maxHeartRateBpm;
        if (mhrNum == null) { mhrNum = maxHeartRateBpm; }

        var cmdFields = {
            "type" => { "stringValue" => evtType },
            "cmdId" => { "stringValue" => cmdId },
            "_cmdId" => { "stringValue" => cmdId },
            "_ts" => { "integerValue" => tsStr }
        };

        if (evtType.equals("INCREMENT_ARROW") || evtType.equals("DECREMENT_ARROW")) {
            cmdFields["delta"] = { "integerValue" => $.clampInt(deltaNum, -20, 20).toString() };
            cmdFields["source"] = { "stringValue" => (valStr.length() > 0) ? valStr : "watch_manual" };
            cmdFields["totalScore"] = { "integerValue" => $.clampInt(scNum, 0, 100000).toString() };
        } else if (evtType.equals("SCORE_INPUT")) {
            cmdFields["value"] = { "stringValue" => valStr };
            cmdFields["totalScore"] = { "integerValue" => $.clampInt(scNum, 0, 100000).toString() };
        } else if (evtType.equals("UNDO_ARROW")) {
            cmdFields["totalScore"] = { "integerValue" => $.clampInt(scNum, 0, 100000).toString() };
        } else if (evtType.equals("ANALYSIS_MANUAL_START") || evtType.equals("ANALYSIS_MANUAL_STOP")) {
            cmdFields["ts"] = { "integerValue" => tsStr };
            cmdFields["source"] = { "stringValue" => "watch_manual" };
        } else if (evtType.equals("ANALYSIS_ZERO_VECTOR")) {
            var safeVecJson = (valStr.length() > 200) ? valStr.substring(0, 200) : valStr;
            cmdFields["analysisShotJson"] = { "stringValue" => safeVecJson };
            cmdFields["source"] = { "stringValue" => "GARMIN_CIQ" };
        } else if (evtType.equals("ANALYSIS_SHOT")) {
            var safeJson = (valStr.length() > 3500) ? valStr.substring(0, 3500) : valStr;
            cmdFields["analysisShotJson"] = { "stringValue" => safeJson };
            if (hrNum >= 35 && hrNum <= 240) {
                cmdFields["heartRateBpm"] = { "integerValue" => hrNum.toString() };
            }
        } else if (evtType.equals("FINISH_SESSION_FROM_WATCH")) {
            cmdFields["totalScore"] = { "integerValue" => $.clampInt(scNum, 0, 100000).toString() };
            cmdFields["stepsCount"] = { "integerValue" => $.clampInt(stNum, 0, 1000000).toString() };
            cmdFields["distanceWalkedM"] = { "integerValue" => $.clampInt(dmNum, 0, 1000000).toString() };
            cmdFields["activeKcal"] = { "integerValue" => $.clampInt(kcNum, 0, 100000).toString() };
            if (hrNum >= 35 && hrNum <= 240) {
                cmdFields["heartRateBpm"] = { "integerValue" => hrNum.toString() };
            }
            if (ahrNum >= 35 && ahrNum <= 240) {
                cmdFields["avgHeartRateBpm"] = { "integerValue" => ahrNum.toString() };
            }
            if (mhrNum >= 35 && mhrNum <= 240) {
                cmdFields["maxHeartRateBpm"] = { "integerValue" => mhrNum.toString() };
            }
        }

        var docFields = buildTelemetryDocFields(cmdFields, cmdId, seqNum, stNum, dmNum, kcNum, hrNum, ahrNum, mhrNum);
        mPatchInFlight = true;
        mPatchInFlightMs = now;
        mInFlightCmdId = cmdId;
        sendCloudPatch(docFields);
    }

    function generateFreshWatchLinkCode() as Lang.String {
        ensureWatchDeviceId();
        var tSec = Time.now().value().toNumber();
        var tMs = System.getTimer();
        var seed = (tSec + tMs + (mLinkReqRetries * 137)).abs();
        var codeNum = 100 + (seed % 900);
        var built = codeNum.toString();
        pairingCode = built;
        hasPairingCode = true;
        $.parsePairingDigitsIntoArray(built, pairingDigits);
        return built;
    }

    function regenerateWatchLinkCode() as Void {
        mCloudSessionToken = "";
        isCloudSynced = false;
        mCloudSyncOk = false;
        mCloudErrorState = "";
        mLinkReqPublished = false;
        mLinkReqInFlight = false;
        mLinkReqRetries = mLinkReqRetries + 1;
        mPendingClaimCleanupCode = "";
        mLastRemoteStateSig = "";
        mPendingCmdQueue = [] as Lang.Array<Lang.Dictionary>;
        mAwaitingPhoneSync = false;
        mLatestEnqueuedCmdId = "";
        generateFreshWatchLinkCode();
        saveStateToStorage();
        safeVibrate([new Attention.VibeProfile(50, 40)]);
        publishWatchLinkRequest();
        WatchUi.requestUpdate();
    }

    (:typecheck(false))
    function publishWatchLinkRequest() as Void {
        if (mLinkReqInFlight) {
            return;
        }
        ensureWatchDeviceId();
        if (!hasPairingCode || !$.isValidPairingCode(pairingCode)) {
            generateFreshWatchLinkCode();
        }
        mLinkReqInFlight = true;
        mCloudErrorState = "";
        var nowMs = Time.now().value().toLong() * 1000l + (System.getTimer() % 1000);
        var expMs = nowMs + 840000l;
        var reqFields = {
            "code" => { "stringValue" => pairingCode },
            "watchDeviceId" => { "stringValue" => mWatchDeviceId },
            "watchSource" => { "stringValue" => "GARMIN_CIQ" },
            "status" => { "stringValue" => "PENDING" },
            "sessionToken" => { "stringValue" => "" },
            "ownerHash" => { "stringValue" => "" },
            "createdAt" => { "integerValue" => nowMs.toString() },
            "updatedAt" => { "integerValue" => nowMs.toString() },
            "expiresAt" => { "integerValue" => expMs.toString() }
        };
        var commitUrl = "https://firestore.googleapis.com/v1/projects/archery101010-c0bb4/databases/(default)/documents:commit";
        var commitBody = {
            "writes" => [
                {
                    "update" => {
                        "name" => "projects/archery101010-c0bb4/databases/(default)/documents/watch_link_requests/" + pairingCode,
                        "fields" => reqFields
                    }
                }
            ]
        };
        var options = {
            :method => Communications.HTTP_REQUEST_METHOD_POST,
            :headers => {
                "Content-Type" => Communications.REQUEST_CONTENT_TYPE_JSON
            },
            :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON
        };
        try {
            Communications.makeWebRequest(commitUrl, commitBody, options, method(:onWatchLinkPublishResponse));
        } catch (ex) {
            mLinkReqInFlight = false;
            mCloudErrorState = "NO_BLE";
        }
        WatchUi.requestUpdate();
    }

    (:typecheck(false))
    function onWatchLinkPublishResponse(responseCode, data) as Void {
        mLinkReqInFlight = false;
        if (responseCode == 200) {
            mLinkReqPublished = true;
            mLinkReqPublishedMs = System.getTimer();
            mLinkReqRetries = 0;
            mCloudErrorState = "";
            saveStateToStorage();
            WatchUi.requestUpdate();
            return;
        }
        if (responseCode == 403 && mLinkReqRetries < 3) {
            mLinkReqRetries = mLinkReqRetries + 1;
            generateFreshWatchLinkCode();
            publishWatchLinkRequest();
            return;
        }
        mLinkReqPublished = false;
        mCloudErrorState = (responseCode < 0) ? "NO_BLE" : "EXPIRED";
        WatchUi.requestUpdate();
    }

    (:typecheck(false))
    function pollWatchLinkRequest() as Void {
        if (!mLinkReqPublished || mLinkReqInFlight || !$.isValidPairingCode(pairingCode)) {
            return;
        }
        mLinkReqInFlight = true;
        var url =
            "https://firestore.googleapis.com/v1/projects/archery101010-c0bb4/databases/(default)/documents/watch_link_requests/" +
            pairingCode;
        var options = {
            :method => Communications.HTTP_REQUEST_METHOD_GET,
            :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON
        };
        try {
            Communications.makeWebRequest(url, null, options, method(:onWatchLinkPollResponse));
        } catch (ex) {
            mLinkReqInFlight = false;
            mCloudErrorState = "NO_BLE";
        }
    }

    (:typecheck(false))
    function onWatchLinkPollResponse(responseCode, data) as Void {
        mLinkReqInFlight = false;
        if (responseCode == 200 && data != null && (data instanceof Lang.Dictionary) && data.hasKey("fields")) {
            var fields = data["fields"];
            if (fields instanceof Lang.Dictionary) {
                var st = $.extractFsString(fields, "status", "");
                var tok = $.extractFsString(fields, "sessionToken", "");
                if (st.equals("APPROVED") && $.isValidSessionToken(tok)) {
                    mCloudSessionToken = tok;
                    mLinkReqPublished = false;
                    mCloudErrorState = "";
                    isCloudSynced = true;
                    mCloudSyncOk = true;
                    mLastRemoteStateSig = "";
                    mPendingClaimCleanupCode = pairingCode;
                    if (screenIdx == 0) {
                        screenIdx = 1;
                    }
                    saveStateToStorage();
                    safeVibrate([
                        new Attention.VibeProfile(65, 60),
                        new Attention.VibeProfile(0, 45),
                        new Attention.VibeProfile(90, 90)
                    ]);
                    sendTelemetryPing();
                    WatchUi.requestUpdate();
                    return;
                }
            }
            mCloudErrorState = "";
            return;
        }
        if (responseCode == 403 || responseCode == 404) {
            mLinkReqPublished = false;
            if (screenIdx == 4 || screenIdx == 0) {
                generateFreshWatchLinkCode();
                publishWatchLinkRequest();
            }
            return;
        }
        if (responseCode < 0) {
            mCloudErrorState = "NO_BLE";
            WatchUi.requestUpdate();
        }
    }

    (:typecheck(false))
    function claimWatchLinkRequestCleanup(cleanCode as Lang.String) as Void {
        if (!$.isValidPairingCode(cleanCode)) {
            return;
        }
        var nowMsStr = (Time.now().value().toLong() * 1000l + (System.getTimer() % 1000)).toString();
        var commitUrl = "https://firestore.googleapis.com/v1/projects/archery101010-c0bb4/databases/(default)/documents:commit";
        var commitBody = {
            "writes" => [
                {
                    "update" => {
                        "name" => "projects/archery101010-c0bb4/databases/(default)/documents/watch_link_requests/" + cleanCode,
                        "fields" => {
                            "status" => { "stringValue" => "CLAIMED" },
                            "sessionToken" => { "stringValue" => "" },
                            "updatedAt" => { "integerValue" => nowMsStr }
                        }
                    },
                    "updateMask" => {
                        "fieldPaths" => ["status", "sessionToken", "updatedAt"]
                    },
                    "currentDocument" => { "exists" => true }
                }
            ]
        };
        var options = {
            :method => Communications.HTTP_REQUEST_METHOD_POST,
            :headers => {
                "Content-Type" => Communications.REQUEST_CONTENT_TYPE_JSON
            },
            :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON
        };
        try {
            Communications.makeWebRequest(commitUrl, commitBody, options, method(:onWatchLinkCleanupResponse));
        } catch (ex) {}
    }

    (:typecheck(false))
    function onWatchLinkCleanupResponse(responseCode, data) as Void {
        if (mLastRemoteStateSig.length() == 0 && $.isValidSessionToken(mCloudSessionToken)) {
            mLastCloudPollMs = System.getTimer();
            pollFirestoreCloud();
        }
    }

    (:typecheck(false))
    function sendCloudPatch(docFields as Lang.Dictionary) as Void {
        if (!$.isValidSessionToken(mCloudSessionToken) || docFields == null) {
            mPatchInFlight = false;
            return;
        }
        var allowedKeys = [
            "lastWatchCmd", "lastWatchCmdId", "lastWatchCmdSeq",
            "watchStepsCount", "watchDistanceM", "watchCaloriesKcal",
            "watchHeartRateBpm", "watchAvgHeartRateBpm", "watchMaxHeartRateBpm",
            "watchHeartbeatAt", "calibrateZeroAt", "zeroGravityVec",
            "watchSource", "watchDeviceId", "updatedAt"
        ] as Lang.Array<Lang.String>;

        var maskPaths = [] as Lang.Array<Lang.String>;
        for (var i = 0; i < allowedKeys.size(); i++) {
            var key = allowedKeys[i];
            if (docFields.hasKey(key)) {
                maskPaths.add(key);
            }
        }
        if (maskPaths.size() == 0) {
            mPatchInFlight = false;
            return;
        }

        var commitUrl = "https://firestore.googleapis.com/v1/projects/archery101010-c0bb4/databases/(default)/documents:commit";
        var commitBody = {
            "writes" => [
                {
                    "update" => {
                        "name" => "projects/archery101010-c0bb4/databases/(default)/documents/watch_sessions/" + mCloudSessionToken,
                        "fields" => docFields
                    },
                    "updateMask" => { "fieldPaths" => maskPaths },
                    "currentDocument" => { "exists" => true }
                }
            ]
        };

        var options = {
            :method => Communications.HTTP_REQUEST_METHOD_POST,
            :headers => {
                "Content-Type" => Communications.REQUEST_CONTENT_TYPE_JSON
            },
            :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON
        };

        try {
            Communications.makeWebRequest(commitUrl, commitBody, options, method(:onCloudPatchResponse));
        } catch (ex) {
            mPatchInFlight = false;
            mInFlightCmdId = "";
            mCloudErrorState = "NO_BLE";
        }
    }

    (:typecheck(false))
    function handleCloudSessionExpiredOrInvalid(responseCode as Lang.Number) as Void {
        mPatchInFlight = false;
        mInFlightCmdId = "";
        mCloudSessionToken = "";
        mCloudSyncOk = false;
        isCloudSynced = false;
        mCloudErrorState = (responseCode == 404) ? "INVALID" : "EXPIRED";
        mLinkReqPublished = false;
        saveStateToStorage();
        WatchUi.requestUpdate();
    }

    (:typecheck(false))
    function onCloudPatchResponse(responseCode, data) as Void {
        try {
        mPatchInFlight = false;
        if (responseCode == 200) {
            var completedCmd = (mInFlightCmdId.length() > 0);
            if (completedCmd && mPendingCmdQueue.size() > 0) {
                var headId = mPendingCmdQueue[0]["id"].toString();
                if (headId.equals(mInFlightCmdId)) {
                    mPendingCmdQueue = mPendingCmdQueue.slice(1, mPendingCmdQueue.size()) as Lang.Array<Lang.Dictionary>;
                    saveQueueToStorage();
                }
            }
            mInFlightCmdId = "";
            if (completedCmd) {
                mPatchInFlightMs = System.getTimer();
            }
            mCloudErrorState = "";
            mCloudSyncOk = true;
            if (!isCloudSynced) {
                isCloudSynced = true;
            }
            if (mPendingClaimCleanupCode.length() > 0) {
                var cleanCode = mPendingClaimCleanupCode;
                mPendingClaimCleanupCode = "";
                claimWatchLinkRequestCleanup(cleanCode);
            } else if (mPendingCmdQueue.size() > 0) {
                // Defer next queued command to 700ms onSensorTick so Firestore onSnapshot delivers every shot individually
                mLastCloudPollMs = System.getTimer();
            } else if (mLastRemoteStateSig.length() == 0) {
                pollFirestoreCloud();
            }
            WatchUi.requestUpdate();
            return;
        }

        mInFlightCmdId = "";
        if (responseCode == 401 || responseCode == 403 || responseCode == 404) {
            mPendingCmdQueue = [] as Lang.Array<Lang.Dictionary>;
            saveQueueToStorage();
            handleCloudSessionExpiredOrInvalid(responseCode);
            return;
        }

        if (responseCode < 0) {
            mCloudErrorState = "NO_BLE";
        }
        if (isCloudSynced && responseCode != -101) {
            mCloudSyncOk = false;
            isCloudSynced = false;
        }
        WatchUi.requestUpdate();
        } catch (exPatchResp) {
            mPatchInFlight = false;
        }
    }

    (:typecheck(false))
    function pollFirestoreCloud() as Void {
        if (!$.isValidSessionToken(mCloudSessionToken)) {
            return;
        }
        if (mPendingCmdQueue.size() > 0) {
            flushNextQueuedCommand();
            return;
        }
        var now = System.getTimer();
        if (mPatchInFlight && now >= mPatchInFlightMs && (now - mPatchInFlightMs) < 12000) {
            return;
        }

        var url =
            "https://firestore.googleapis.com/v1/projects/archery101010-c0bb4/databases/(default)/documents/watch_sessions/" +
            mCloudSessionToken;

        var options = {
            :method => Communications.HTTP_REQUEST_METHOD_GET,
            :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON
        };
        try {
            Communications.makeWebRequest(url, null, options, method(:onCloudPollResponse));
        } catch (ex) {
            mCloudErrorState = "NO_BLE";
        }
    }

    (:typecheck(false))
    function captureGarminZeroVecAndSync() as Void {
        var sumX = mImuFloats[0];
        var sumY = mImuFloats[1];
        var sumZ = mImuFloats[2];
        var n = 1;
        var ring = mAnaRing;
        if (ring != null && ring[1] != null && ring[2] != null && ring[3] != null && mAnaCount >= 4) {
            sumX = 0.0; sumY = 0.0; sumZ = 0.0; n = 0;
            var take = (mAnaCount < 18) ? mAnaCount : 18;
            for (var i = 0; i < take; i++) {
                var rIdx = (mAnaIdx - 1 - i + mAnaSize) % mAnaSize;
                sumX = sumX + ring[1][rIdx];
                sumY = sumY + ring[2][rIdx];
                sumZ = sumZ + ring[3][rIdx];
                n = n + 1;
            }
        } else {
            try {
                var info = Sensor.getInfo();
                if (info != null && (info has :accel) && info.accel != null && info.accel.size() >= 3 && info.accel[0] != null && info.accel[1] != null && info.accel[2] != null) {
                    sumX = -info.accel[0].toFloat();
                    sumY = -info.accel[1].toFloat();
                    sumZ = -info.accel[2].toFloat();
                }
            } catch (ex) {}
        }
        var zxMg = (sumX / n).toNumber();
        var zyMg = (sumY / n).toNumber();
        var zzMg = (sumZ / n).toNumber();
        mCalZeroVec = [zxMg, zyMg, zzMg] as Lang.Array<Lang.Number>;
        var vecJsonMs2 = "[" + $.fmtSignedMs2(zxMg) + "," + $.fmtSignedMs2(zyMg) + "," + $.fmtSignedMs2(zzMg) + "]";
        safeVibrate([new Attention.VibeProfile(65, 55)]);
        enqueueWatchCommand("ANALYSIS_ZERO_VECTOR", vecJsonMs2, 0);
    }

    (:typecheck(false))
    function applyCalibrationJsonString(calJson as Lang.String, nowTimer as Lang.Number, defaultLagMs as Lang.Number, phoneUpdatedAt as Lang.Long) as Void {
        if (calJson.length() == 0) {
            return;
        }
        if (calJson.find("\"bowWrist\":\"RIGHT\"") != null) {
            bowWristStr = "RIGHT";
        } else if (calJson.find("\"bowWrist\":\"LEFT\"") != null) {
            bowWristStr = "LEFT";
        }
        var ssVal = $.extractJsonFloat(calJson, "\"settleScale\":");
        if (ssVal != null) {
            if (ssVal < 0.55) { ssVal = 0.55; }
            if (ssVal > 1.45) { ssVal = 1.45; }
            mSettleScale = ssVal;
        }
        var parsedZeroMg = $.extractJsonZeroVecMg(calJson);
        if (parsedZeroMg != null) {
            mCalZeroVec = parsedZeroMg;
        }
        var nowEpochMs = Time.now().value().toLong() * 1000l;
        var reqZero = $.extractJsonLong(calJson, "\"calibrateZeroAt\":");
        if (reqZero != null && reqZero > 0l && reqZero != mLastCalibrateZeroTs) {
            var wallZeroAgeMs = (nowEpochMs - reqZero).abs();
            if (mLastCalibrateZeroTs == 0l && wallZeroAgeMs > 15000l) {
                mLastCalibrateZeroTs = reqZero;
            } else if (wallZeroAgeMs <= 20000l) {
                mLastCalibrateZeroTs = reqZero;
                captureGarminZeroVecAndSync();
            } else {
                mLastCalibrateZeroTs = reqZero;
            }
        }
        if (!analysisMode) {
            return;
        }
        var reqStart = $.extractJsonLong(calJson, "\"manualStartAt\":");
        var reqStop = $.extractJsonLong(calJson, "\"manualStopAt\":");
        var isWatchOrigStart = (calJson.find("\"manualStartSource\":\"watch\"") != null);
        if (!mManualBaselineSeeded && !manualAnalysisRecording) {
            mManualBaselineSeeded = true;
            if (isWatchOrigStart) {
                if (reqStart != null && reqStart > 0l) {
                    mLastRemoteStartTs = reqStart;
                    mLastConsumedStartTs = reqStart;
                }
                if (reqStop != null && reqStop > 0l) {
                    mLastRemoteStopTs = reqStop;
                }
                return;
            }
            if (reqStop != null && reqStop > 0l && (reqStart == null || reqStop >= reqStart)) {
                // Never replay an already-stopped pre-pairing shot stored in watch_sessions
                mLastRemoteStopTs = reqStop;
                if (reqStart != null && reqStart > 0l) {
                    mLastRemoteStartTs = reqStart;
                    mLastConsumedStartTs = reqStart;
                }
                return;
            } else if (reqStart != null && reqStart > 0l) {
                var wallInitStartAge = (nowEpochMs - reqStart).abs();
                var docInitStartAge = (phoneUpdatedAt > reqStart) ? (phoneUpdatedAt - reqStart) : 0l;
                if (wallInitStartAge > 25000l || docInitStartAge > 25000l) {
                    mLastRemoteStartTs = reqStart;
                    mLastConsumedStartTs = reqStart;
                    return;
                }
            }
        }
        if (reqStart != null && reqStart > 0l && reqStart != mLastRemoteStartTs && reqStart != mLastConsumedStartTs && (reqStop == null || reqStop < reqStart)) {
            var startWallAge = (nowEpochMs - reqStart).abs();
            var startDocAge = (phoneUpdatedAt > reqStart) ? (phoneUpdatedAt - reqStart) : 0l;
            mLastRemoteStartTs = reqStart;
            if (isWatchOrigStart) {
                mLastConsumedStartTs = reqStart;
            } else if (startWallAge <= 45000l && startDocAge <= 35000l) {
                startManualAnalysisWithPhoneTs(false, defaultLagMs, reqStart);
            } else {
                mLastConsumedStartTs = reqStart;
            }
        }
        if (reqStop != null && reqStop > 0l && reqStop != mLastRemoteStopTs && (reqStart == null || reqStop >= reqStart)) {
            var stopWallAge = (nowEpochMs - reqStop).abs();
            var stopDocAge = (phoneUpdatedAt > reqStop) ? (phoneUpdatedAt - reqStop) : 0l;
            mLastRemoteStopTs = reqStop;
            if (reqStart != null && reqStart > 0l) {
                mLastRemoteStartTs = reqStart;
            }
            if (manualAnalysisRecording) {
                if (!mManualStartFromWatch && !isWatchOrigStart && reqStart != null && reqStart > 0l && reqStop > reqStart) {
                    mManualStartPhoneTs = reqStart;
                }
                stopManualAnalysisWithPhoneTs(false, defaultLagMs, reqStop);
            } else if (!isWatchOrigStart && stopWallAge <= 35000l && stopDocAge <= 25000l && reqStart != null && reqStart > 0l && reqStop > reqStart && reqStart != mLastConsumedStartTs) {
                emitLateManualWindowFromPhone(reqStart, reqStop, defaultLagMs);
            } else if (reqStart != null && reqStart > 0l) {
                mLastConsumedStartTs = reqStart;
            }
        }
    }

    (:typecheck(false))
    function onCloudPollResponse(responseCode, data) as Void {
        try {
        if (responseCode == 401 || responseCode == 403 || responseCode == 404) {
            handleCloudSessionExpiredOrInvalid(responseCode);
            return;
        }
        if (responseCode < 0) {
            mCloudErrorState = "NO_BLE";
            if (isCloudSynced || mCloudSyncOk) {
                mCloudSyncOk = false;
                isCloudSynced = false;
                WatchUi.requestUpdate();
            }
            return;
        }
        if (responseCode == 200 && data != null && (data instanceof Lang.Dictionary)) {
            mCloudErrorState = "";
            mCloudSyncOk = true;
            isCloudSynced = true;
            if (!data.hasKey("fields")) {
                WatchUi.requestUpdate();
                return;
            }
            var fields = data["fields"];
            if (!(fields instanceof Lang.Dictionary)) {
                return;
            }

            var sessionActive = $.extractFsBool(fields, "sessionActive", true);
            var incomingSid = $.extractFsString(fields, "sessionId", "");
            var fsArrows = $.extractFsInt(fields, "arrowsCount", arrowsCount);
            var fsScore = $.extractFsInt(fields, "totalScore", totalScore);
            var fsRoundMax = $.extractFsInt(fields, "roundScoreMax", roundScoreMax);
            var fsEnd = $.extractFsInt(fields, "currentEnd", currentEnd);
            var fsDistM = $.extractFsInt(fields, "distanceM", distanceM);
            var fsGpsActive = $.extractFsBool(fields, "gpsActive", mRemoteGpsActive);
            var fsPerEnd = $.extractFsInt(fields, "arrowsPerEnd", arrowsPerEnd);
            var fsTotalEnds = $.extractFsInt(fields, "totalEnds", endsCount);
            var fsPractice = $.extractFsString(fields, "practiceType", "");
            var fsAnalysis = $.extractFsBool(fields, "analysisMode", fsPractice.equals("Análisis") ? true : analysisMode);
            var fsAutoDetect = $.extractFsBool(fields, "autoDetectEnabled", autoDetectEnabled);
            var fsSens = $.clampInt($.extractFsInt(fields, "sensitivityLevel", sensitivityLevel), 0, 2);
            var fsBow = $.extractFsString(fields, "bowType", bowTypeStr);
            var fsCalJson = $.extractFsString(fields, "analysisCalibrationJson", "");
            var cloudLastCmdId = $.extractFsString(fields, "lastWatchCmdId", "");
            var calZeroTs = $.extractFsLong(fields, "calibrateZeroAt", 0l);
            var fsUpdatedAt = $.extractFsLong(fields, "updatedAt", 0l);

            var hasEndArrowsField = false;
            var parsedEndArrows = [] as Lang.Array<Lang.String>;
            var endArrowsJoined = "";
            if (fields.hasKey("currentEndArrows") && fields["currentEndArrows"] instanceof Lang.Dictionary) {
                var arrNode = fields["currentEndArrows"];
                if (arrNode.hasKey("arrayValue") && arrNode["arrayValue"] instanceof Lang.Dictionary) {
                    hasEndArrowsField = true;
                    var av = arrNode["arrayValue"];
                    if (av.hasKey("values") && av["values"] instanceof Lang.Array) {
                        var vals = av["values"];
                        for (var i = 0; i < vals.size(); i++) {
                            var item = vals[i];
                            if ((item instanceof Lang.Dictionary) && item.hasKey("stringValue") && item["stringValue"] != null) {
                                var sv = item["stringValue"].toString();
                                parsedEndArrows.add(sv);
                                endArrowsJoined = endArrowsJoined + ((i > 0) ? "," : "") + sv;
                            }
                        }
                    }
                }
            }

            var remoteSig = (sessionActive ? "1|" : "0|") + incomingSid + "|" +
                fsArrows.toString() + "|" + fsScore.toString() + "|" + fsEnd.toString() + "|" +
                endArrowsJoined + "|" + fsDistM.toString() + "|" + fsPerEnd.toString() + "|" +
                fsTotalEnds.toString() + "|" + (fsAnalysis ? "1|" : "0|") + (fsAutoDetect ? "1|" : "0|") + fsCalJson;
            var remoteStateChanged = false;
            if (mLastRemoteStateSig.length() == 0) {
                mLastRemoteStateSig = remoteSig;
                remoteStateChanged = true;
            } else if (!remoteSig.equals(mLastRemoteStateSig)) {
                mLastRemoteStateSig = remoteSig;
                mLastActivityMs = System.getTimer();
                remoteStateChanged = true;
            }

            var nowTimer = System.getTimer();
            var elapsedSinceLocal = (nowTimer >= mLastLocalActionMs) ? (nowTimer - mLastLocalActionMs) : 999999;

            if (!sessionActive) {
                if (analysisMode) {
                    analysisMode = false;
                    manualAnalysisRecording = false;
                    manualAnalysisStartTimerMs = 0;
                    mManualStartPhoneTs = 0l;
                    mManualStartFromWatch = false;
                    syncHighFreqAccelerometer();
                }
                if (mPendingCmdQueue.size() == 0 && !mAwaitingPhoneSync && (mLastLocalActionMs == 0 || elapsedSinceLocal > 6000)) {
                    if (arrowsCount > 0 || totalScore > 0 || stepsCount > 0 || distanceWalkedM > 0) {
                        resetAllCounters("");
                    }
                }
                WatchUi.requestUpdate();
                return;
            }

            if (mPendingCmdQueue.size() > 0) {
                flushNextQueuedCommand();
            } else {
                var switchedToNewSession = (incomingSid.length() > 0 && currentSessionId.length() > 0 && !incomingSid.equals(currentSessionId));
                if (switchedToNewSession) {
                    mAwaitingPhoneSync = false;
                    mLatestEnqueuedCmdId = "";
                    resetAllCounters(incomingSid);
                } else if (incomingSid.length() > 0) {
                    currentSessionId = incomingSid;
                }

                // AUD-GAR-01: Never overwrite local arrow/score state while queue has items OR until cloud catches up to latest command
                var cmdIdMatched = (mLatestEnqueuedCmdId.length() == 0) || cloudLastCmdId.equals(mLatestEnqueuedCmdId);
                if (mAwaitingPhoneSync && cmdIdMatched) {
                    if ((fsArrows == arrowsCount && fsScore == totalScore && fsEnd == currentEnd) || fsArrows > arrowsCount) {
                        mAwaitingPhoneSync = false;
                    }
                }

                var recentlyTapped = (nowTimer >= mLastLocalActionMs) && (elapsedSinceLocal < 3500);
                if (!recentlyTapped && cmdIdMatched && !mAwaitingPhoneSync) {
                    arrowsCount = fsArrows;
                    totalScore = fsScore;
                    currentEnd = fsEnd;
                    if (hasEndArrowsField) {
                        currentEndArrows = parsedEndArrows;
                    }
                }
            }

            roundScoreMax = fsRoundMax;
            distanceM = fsDistM;
            mRemoteGpsActive = fsGpsActive;
            arrowsPerEnd = fsPerEnd;
            endsCount = fsTotalEnds;
            sensitivityLevel = fsSens;
            if (fsBow.length() > 0) {
                bowTypeStr = fsBow;
            }
            bowPoundageLbs = $.extractFsInt(fields, "bowPoundageLbs", bowPoundageLbs);

            autoDetectEnabled = fsAutoDetect;
            if (fsAnalysis != analysisMode) {
                analysisMode = fsAnalysis;
                remoteStateChanged = true;
                if (analysisMode) {
                    mAutoQuietMs = 0;
                    mAutoPendingMs = 0;
                    mLastAutoShotMs = nowTimer;
                    ensureAnalysisBuffersAllocated();
                    syncHighFreqAccelerometer();
                    if (screenIdx == 0) {
                        screenIdx = 1;
                    }
                } else {
                    manualAnalysisRecording = false;
                    manualAnalysisStartTimerMs = 0;
                    mManualStartPhoneTs = 0l;
                    mManualStartFromWatch = false;
                    mAutoQuietMs = 0;
                    mAutoPendingMs = 0;
                    mPendingAnaJob = null;
                }
            }

            // Top-level zero-gravity reference calibration fallback
            var nowEpochTop = Time.now().value().toLong() * 1000l;
            if (calZeroTs > 0l && calZeroTs != mLastCalibrateZeroTs) {
                var topZeroAge = (nowEpochTop - calZeroTs).abs();
                if (mLastCalibrateZeroTs == 0l && topZeroAge > 15000l) {
                    mLastCalibrateZeroTs = calZeroTs;
                } else if (topZeroAge <= 20000l) {
                    mLastCalibrateZeroTs = calZeroTs;
                    captureGarminZeroVecAndSync();
                } else {
                    mLastCalibrateZeroTs = calZeroTs;
                }
            }

            // Clock-skew-immune Cloud Calibration & INICIO -> FINAL Window (with late-window recovery)
            if (fsCalJson.length() > 0) {
                applyCalibrationJsonString(fsCalJson, nowTimer, 450, fsUpdatedAt);
            }

            syncHighFreqAccelerometer();
            syncGpsTrackingState();
            if (remoteStateChanged) {
                saveStateToStorage();
                WatchUi.requestUpdate();
            }
        }
        } catch (exPollResp) {}
    }

    // =========================================================================
    // Crisp Matte OLED & 1-Bit Monochrome UI Renderer (All 87 Garmin Models)
    // =========================================================================

    (:typecheck(false))
    function getUiFont(slot as Lang.Number, fallback as Graphics.FontType) as Graphics.FontType {
        var f = mUiAssets[slot];
        return (f != null && !mApp.isBootSkipped("U_FONT")) ? f : fallback;
    }

    (:typecheck(false))
    function drawArchery101010Header(
        dc as Graphics.Dc,
        w as Lang.Number,
        h as Lang.Number,
        s as Lang.Float,
        statusLabel as Lang.String,
        compact as Lang.Boolean,
        isMono as Lang.Boolean
    ) as Void {
        var fMicro = getUiFont(1, Graphics.FONT_XTINY);
        var safeTopRightX = isMono ? (w - 63) : w;
        var topCx = isMono ? ((6 + safeTopRightX) / 2) : (w / 2);

        var logoTopY = isMono ? 6 : ((compact ? 19.0 : 22.0) * s).toNumber();
        var logoBottomY = logoTopY + (isMono ? 11 : (12.0 * s).toNumber());
        var logoRes = mApp.isBootSkipped("U_LOGO") ? null : mUiAssets[0];
        var drewLogo = false;
        if (logoRes != null) {
            bootMark("U_LOGO");
            try {
                var lw = logoRes.getWidth();
                var lx = topCx - (lw / 2);
                if (isMono && (lx + lw) > safeTopRightX) { lx = safeTopRightX - lw; }
                if (lx < 4) { lx = 4; }
                dc.drawBitmap(lx, logoTopY, logoRes);
                logoBottomY = logoTopY + logoRes.getHeight();
                drewLogo = true;
            } catch (ex) {
                drewLogo = false;
            }
        }
        bootMark(mDrawStage);
        if (!drewLogo) {
            dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
            dc.drawText(topCx, logoTopY + 5, fMicro, "ARCHERY 101010", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }

        var pillY = logoBottomY + (isMono ? 3 : ((compact ? 4.0 : 6.0) * s).toNumber());
        var minPillH = isMono ? 15 : ((compact ? 15.0 : 17.0) * s).toNumber();
        var pillH = dc.getFontHeight(fMicro) + (isMono ? 2 : (1.0 * s).toNumber());
        if (pillH < minPillH) { pillH = minPillH; }

        var maxPillW = isMono ? (safeTopRightX - 6) : ((compact ? 162.0 : 176.0) * s).toNumber();
        var minPillW = isMono ? 64 : ((compact ? 96.0 : 112.0) * s).toNumber();
        var pillW = dc.getTextWidthInPixels(statusLabel, fMicro) + (isMono ? 10 : (20.0 * s).toNumber());
        if (pillW < minPillW) { pillW = minPillW; }
        if (pillW > maxPillW) { pillW = maxPillW; }
        var pillX = topCx - (pillW / 2);
        if (isMono && (pillX + pillW) > safeTopRightX) { pillX = safeTopRightX - pillW; }
        if (pillX < 4) { pillX = 4; }

        var isYellow = (statusLabel.find("EDIT") != null)
            || (statusLabel.find("ENVIADO") != null)
            || (statusLabel.find("SAVED") != null)
            || (statusLabel.find("CONFIRMAR") != null)
            || (statusLabel.find("CONFIRM") != null)
            || (statusLabel.find("ATRÁS") != null)
            || (statusLabel.find("BACK") != null);
        var isDanger = (statusLabel.find("EXPIRADO") != null)
            || (statusLabel.find("EXPIRED") != null)
            || (statusLabel.find("INVÁLIDO") != null)
            || (statusLabel.find("INVALID") != null)
            || (statusLabel.find("VINCULA") != null);
        var isMuted = (statusLabel.find("MANUAL") != null)
            || (statusLabel.find("SIN ") != null)
            || (statusLabel.find("NO ") != null)
            || (statusLabel.find("TOCA") != null)
            || (statusLabel.find("PULSA") != null)
            || (statusLabel.find("TAP") != null)
            || (statusLabel.find("PRESS") != null);

        var fillCol = isMono
            ? ((isYellow || isDanger) ? 0xFFFFFF : 0x000000)
            : (isDanger ? 0x220709 : (isYellow ? 0x121106 : (isMuted ? 0x0A0D13 : 0x050D17)));
        var borderCol = isMono
            ? 0xFFFFFF
            : (isDanger ? 0xFF1E1E : (isYellow ? 0xFFE500 : (isMuted ? 0x475569 : 0x00A8F3)));
        var txtCol = (isMono && (isYellow || isDanger)) ? 0x000000 : Graphics.COLOR_WHITE;

        $.drawCrispBox(dc, pillX, pillY, pillW, pillH, pillH / 2, fillCol, borderCol, (w >= 340) ? 2 : 1);
        dc.setColor(txtCol, Graphics.COLOR_TRANSPARENT);
        dc.drawText(pillX + (pillW / 2), pillY + (pillH / 2), fMicro, statusLabel, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    function drawBootDiagOverlayIfAny(dc as Graphics.Dc) as Void {
        var diag = mApp.bootDiagLabel();
        if (diag.length() > 0) {
            var dw = dc.getWidth();
            var dh = dc.getHeight();
            dc.setColor(0x94A3B8, Graphics.COLOR_TRANSPARENT);
            dc.drawText(dw / 2, dh - (dh / 9), Graphics.FONT_XTINY, "SAFE " + diag, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }
    }

    (:typecheck(false))
    function onUpdate(dc as Graphics.Dc) as Void {
        try {
            var inBoot = isInBootWindow();
            if (mApp.isBootSkipped("U_BODY")) {
                drawSafeModeScreen(dc);
            } else {
                mDrawStage = mApp.isBootSkipped("U_FONT") ? "U_BODY" : "U_FONT";
                if (inBoot) { mApp.bootStage(mDrawStage); }
                drawMainScreen(dc);
                drawBootDiagOverlayIfAny(dc);
            }
            if (inBoot) {
                mApp.bootStage("U_DONE");
                if (mApp.isBootSkipped("S_TIMER")) {
                    closeBootWindowIfElapsed(System.getTimer());
                }
            }
        } catch (exUpd) {
            try { drawSafeModeScreen(dc); } catch (exSafe) {}
        }
    }

    // Minimal system-font render used only if the full renderer crashed on a previous launch
    (:typecheck(false))
    function drawSafeModeScreen(dc as Graphics.Dc) as Void {
        var w = dc.getWidth();
        var h = dc.getHeight();
        var cx = w / 2;
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
        dc.clear();
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h / 5, Graphics.FONT_XTINY, "ARCHERY 101010", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.drawText(cx, h / 2 - (h / 10), Graphics.FONT_NUMBER_MEDIUM, arrowsCount.toString(), Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.drawText(cx, h / 2 + (h / 12), Graphics.FONT_XTINY, isSpanish ? "FLECHAS" : "ARROWS", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        if (heartRateBpm >= 35) {
            dc.drawText(cx, h / 2 + (h / 6), Graphics.FONT_XTINY, heartRateBpm.toString() + " BPM", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }
        dc.setColor(0xFFE500, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h - (h / 5), Graphics.FONT_XTINY, "SAFE " + mApp.bootDiagLabel(), Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    (:typecheck(false))
    function drawScreen0Analysis(
        dc as Graphics.Dc,
        w as Lang.Number,
        h as Lang.Number,
        s as Lang.Float,
        isMono as Lang.Boolean,
        now as Lang.Number
    ) as Void {
        var fMicro = getUiFont(1, Graphics.FONT_XTINY);
        var cx = w / 2;
        var strokePx = (w >= 340) ? 2 : 1;
        var isCompactMono = (h <= 160);
        var exitArmed = (mConfirmExitUntilMs > 0 && now < mConfirmExitUntilMs);
        var maxPillTxtW = isMono ? (w - 76) : (152.0 * s).toNumber();

        var elapsedSec = manualAnalysisRecording ? ((now - manualAnalysisStartTimerMs) / 1000) : 0;
        if (elapsedSec < 0) { elapsedSec = 0; }
        var anaPill = exitArmed
            ? tr("ATRÁS: SALIR", "BACK: EXIT")
            : (manualAnalysisRecording
                ? (tr("GRABANDO · ", "REC · ") + elapsedSec.toString() + "S")
                : ((arrowsCount > 0)
                    ? (tr("TIRO ", "SHOT ") + arrowsCount.toString() + " · " + distanceM.toString() + "M")
                    : (tr("ANÁLISIS · ", "ANALYSIS · ") + distanceM.toString() + "M")));
        if (dc.getTextWidthInPixels(anaPill, fMicro) > maxPillTxtW) {
            anaPill = exitArmed ? tr("SALIR", "EXIT") : (manualAnalysisRecording ? "REC" : tr("ANÁLISIS", "ANALYSIS"));
        }
        drawArchery101010Header(dc, w, h, s, anaPill, !manualAnalysisRecording, isMono);

        var statBoxW = isMono ? (w - 14) : (160.0 * s).toNumber();
        var statBoxH = isMono ? (isCompactMono ? 34 : 38) : (48.0 * s).toNumber();
        var statBoxX = cx - (statBoxW / 2);
        var statBoxY = isMono ? 62 : (60.0 * s).toNumber();
        var statFill = isMono
            ? (manualAnalysisRecording ? 0xFFFFFF : 0x000000)
            : (manualAnalysisRecording ? 0x151105 : 0x0B0E15);
        var statBorder = isMono ? 0xFFFFFF : (manualAnalysisRecording ? 0xFFE500 : 0x00A8F3);
        var statTxtCol = isMono
            ? (manualAnalysisRecording ? 0x000000 : 0xFFFFFF)
            : (manualAnalysisRecording ? 0xFFE500 : Graphics.COLOR_WHITE);

        $.drawCrispBox(dc, statBoxX, statBoxY, statBoxW, statBoxH, isMono ? 5 : (8.0 * s).toNumber(), statFill, statBorder, strokePx);
        var centerTitle = manualAnalysisRecording
            ? (tr("EN CURSO · ", "ACTIVE · ") + elapsedSec.toString() + " s")
            : ((lastAnalysisStabPct > 0)
                ? (tr("ESTAB. ", "STAB. ") + lastAnalysisStabPct.toString() + "%")
                : tr("LISTO · BOTÓN", "READY · BUTTON"));
        var statFont = $.pickFittingFont(dc, centerTitle, statBoxW - 10, getUiFont(3, Graphics.FONT_SMALL), getUiFont(2, Graphics.FONT_XTINY), fMicro);
        dc.setColor(statTxtCol, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, statBoxY + (statBoxH / 2), statFont, centerTitle, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        var aRowY = isMono ? (statBoxY + statBoxH + 5) : (118.0 * s).toNumber();
        var aGap = isMono ? 5 : (7.0 * s).toNumber();
        var aBtnW = (statBoxW - aGap) / 2;
        var aBtnH = isMono ? (isCompactMono ? 25 : 28) : (36.0 * s).toNumber();
        var aRad = isMono ? 5 : (10.0 * s).toNumber();
        lastAnaRowY = aRowY;
        lastAnaBtnH = aBtnH;

        var startBtnX = cx - (statBoxW / 2);
        var startInv = isMono && !manualAnalysisRecording;
        $.drawCrispBox(
            dc,
            startBtnX,
            aRowY,
            aBtnW,
            aBtnH,
            aRad,
            isMono ? (startInv ? 0xFFFFFF : 0x000000) : (manualAnalysisRecording ? 0x09131E : 0x061523),
            isMono ? 0xFFFFFF : 0x00A8F3,
            strokePx
        );
        dc.setColor(isMono ? (startInv ? 0x000000 : 0xFFFFFF) : (manualAnalysisRecording ? 0x94A3B8 : 0x00BFFF), Graphics.COLOR_TRANSPARENT);
        dc.drawText(startBtnX + (aBtnW / 2), aRowY + (aBtnH / 2), fMicro, tr("INICIO", "START"), Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        var stopBtnX = cx + (statBoxW / 2) - aBtnW;
        var stopInv = isMono && manualAnalysisRecording;
        $.drawCrispBox(
            dc,
            stopBtnX,
            aRowY,
            aBtnW,
            aBtnH,
            aRad,
            isMono ? (stopInv ? 0xFFFFFF : 0x000000) : (manualAnalysisRecording ? 0x260709 : 0x0E121B),
            isMono ? 0xFFFFFF : (manualAnalysisRecording ? 0xFF1E1E : 0x334155),
            strokePx
        );
        dc.setColor(isMono ? (stopInv ? 0x000000 : 0xFFFFFF) : (manualAnalysisRecording ? Graphics.COLOR_WHITE : 0x64748B), Graphics.COLOR_TRANSPARENT);
        dc.drawText(stopBtnX + (aBtnW / 2), aRowY + (aBtnH / 2), fMicro, tr("FINAL", "END"), Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        if (!isMono) {
            dc.setColor(0x94A3B8, Graphics.COLOR_TRANSPARENT);
            dc.drawText(cx, (172.0 * s).toNumber(), fMicro, tr("BOTÓN ARRIBA-DER: INICIO/FINAL", "TOP-RIGHT BTN: START/END"), Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }
    }

    (:typecheck(false))
    function drawScreen0Counter(
        dc as Graphics.Dc,
        w as Lang.Number,
        h as Lang.Number,
        s as Lang.Float,
        isMono as Lang.Boolean,
        now as Lang.Number
    ) as Void {
        var fMicro = getUiFont(1, Graphics.FONT_XTINY);
        var fValue = getUiFont(3, Graphics.FONT_SMALL);
        var fHero = getUiFont(4, Graphics.FONT_NUMBER_MEDIUM);
        var cx = w / 2;
        var strokePx = (w >= 340) ? 2 : 1;
        var isCompactMono = (h <= 160);
        var isConnectedNow = (isCloudSynced || isBleConnected);
        var exitArmed = (mConfirmExitUntilMs > 0 && now < mConfirmExitUntilMs);
        var maxPillTxtW = isMono ? (w - 76) : (152.0 * s).toNumber();

        var qCount = mPendingCmdQueue.size();
        var pillTxt = exitArmed
            ? tr("ATRÁS OTRA VEZ", "PRESS BACK AGAIN")
            : (isConnectedNow
                ? ((qCount > 0) ? ("SYNC · " + qCount.toString()) : tr("CONECTADO · LIVE", "SYNCED · LIVE"))
                : ((qCount > 0) ? (tr("COLA · ", "QUEUE · ") + qCount.toString()) : tr("MODO MANUAL", "MANUAL MODE")));
        if (dc.getTextWidthInPixels(pillTxt, fMicro) > maxPillTxtW) {
            pillTxt = exitArmed
                ? tr("ATRÁS: SALIR", "BACK: EXIT")
                : (isConnectedNow ? "LIVE" : "MANUAL");
        }
        drawArchery101010Header(dc, w, h, s, pillTxt, true, isMono);

        var digits = [
            (arrowsCount / 1000) % 10,
            (arrowsCount / 100) % 10,
            (arrowsCount / 10) % 10,
            arrowsCount % 10
        ] as Lang.Array<Lang.Number>;

        var boxW = isMono ? (isCompactMono ? 34 : 36) : (37.0 * s).toNumber();
        var boxH = isMono ? (isCompactMono ? 34 : 38) : (50.0 * s).toNumber();
        var gap = isMono ? 4 : (5.0 * s).toNumber();
        var totalW = (boxW * 4) + (gap * 3);
        var startX = cx - (totalW / 2);
        var startY = isMono ? 62 : (60.0 * s).toNumber();

        for (var i = 0; i < 4; i++) {
            var rx = startX + i * (boxW + gap);
            var cellFill = isMono ? 0x000000 : ((i == 3) ? 0x121107 : 0x0B0E15);
            var cellBorder = isMono ? 0xFFFFFF : ((i == 3) ? 0xFFE500 : 0x3E4756);
            $.drawCrispBox(dc, rx, startY, boxW, boxH, isMono ? 4 : (7.0 * s).toNumber(), cellFill, cellBorder, (isMono && i == 3) ? 2 : strokePx);

            dc.setColor(isMono ? 0xFFFFFF : ((i == 3) ? 0xFFE500 : Graphics.COLOR_WHITE), Graphics.COLOR_TRANSPARENT);
            dc.drawText(rx + (boxW / 2), startY + (boxH / 2), fHero, digits[i].toString(), Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }

        var rowY = isMono ? (startY + boxH + 4) : (118.0 * s).toNumber();
        var btnGap = isMono ? 5 : (7.0 * s).toNumber();
        var btnW = (totalW - btnGap) / 2;
        var btnH = isMono ? (isCompactMono ? 23 : 26) : (36.0 * s).toNumber();
        var btnRad = isMono ? 5 : (10.0 * s).toNumber();

        var minusX = cx - (totalW / 2);
        $.drawCrispBox(dc, minusX, rowY, btnW, btnH, btnRad, isMono ? 0x000000 : 0x180709, isMono ? 0xFFFFFF : 0xFF1E1E, strokePx);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(minusX + (btnW / 2), rowY + (btnH / 2), fValue, "-1", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        var plusX = cx + (totalW / 2) - btnW;
        $.drawCrispBox(dc, plusX, rowY, btnW, btnH, btnRad, isMono ? 0xFFFFFF : 0x061523, isMono ? 0xFFFFFF : 0x00A8F3, strokePx);
        dc.setColor(isMono ? 0x000000 : Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(plusX + (btnW / 2), rowY + (btnH / 2), fValue, "+1", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        var telemStr = $.formatWalkedPrimary(distanceWalkedM, isImperial) + " · " + activeKcal.toString() + " kcal";
        var telemY = isMono ? (rowY + btnH + (isCompactMono ? 9 : 11)) : (168.0 * s).toNumber();
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, telemY, fMicro, telemStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        if (!isMono) {
            var endDistStr = tr("TANDA ", "END ") + currentEnd.toString() + " · " + distanceM.toString() + " M";
            dc.setColor(0x94A3B8, Graphics.COLOR_TRANSPARENT);
            dc.drawText(cx, (186.0 * s).toNumber(), fMicro, endDistStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }
    }

    (:typecheck(false))
    function drawScreen1HeaderMono(
        dc as Graphics.Dc,
        w as Lang.Number,
        ptsStr as Lang.String,
        slotCount as Lang.Number
    ) as Lang.Number {
        var fMicro = getUiFont(1, Graphics.FONT_XTINY);
        var safeRight = w - 63;
        var topAvailW = safeRight - 5;
        var topCenter = 5 + (topAvailW / 2);

        var logoRes1 = mApp.isBootSkipped("U_LOGO") ? null : mUiAssets[0];
        var logoBot1 = 16;
        if (logoRes1 != null) {
            bootMark("U_LOGO");
            try {
                var lw1 = logoRes1.getWidth();
                var lx1 = topCenter - (lw1 / 2);
                if ((lx1 + lw1) > safeRight) { lx1 = safeRight - lw1; }
                if (lx1 < 4) { lx1 = 4; }
                dc.drawBitmap(lx1, 5, logoRes1);
                logoBot1 = 5 + logoRes1.getHeight();
            } catch (ex) {}
            bootMark(mDrawStage);
        }

        var tagY = logoBot1 + 2;
        var tagW = dc.getTextWidthInPixels(ptsStr, fMicro) + 8;
        if (tagW > topAvailW) { tagW = topAvailW; }
        var tagX = topCenter - (tagW / 2);
        $.drawCrispBox(dc, tagX, tagY, tagW, 15, 4, isPadCursorActive ? 0xFFFFFF : 0x000000, 0xFFFFFF, 1);
        dc.setColor(isPadCursorActive ? 0x000000 : 0xFFFFFF, Graphics.COLOR_TRANSPARENT);
        dc.drawText(tagX + (tagW / 2), tagY + 7, fMicro, ptsStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        var mSlotW = (topAvailW - ((slotCount - 1) * 2)) / slotCount;
        if (mSlotW > 14) { mSlotW = 14; }
        if (mSlotW < 10) { mSlotW = 10; }
        var mSlotsTotal = (slotCount * mSlotW) + ((slotCount - 1) * 2);
        var mSlotStartX = topCenter - (mSlotsTotal / 2);
        var mSlotY = tagY + 17;
        for (var msi = 0; msi < slotCount; msi++) {
            var msx = mSlotStartX + msi * (mSlotW + 2);
            var msVal = (msi < currentEndArrows.size()) ? currentEndArrows[msi] : "-";
            $.drawCrispBox(dc, msx, mSlotY, mSlotW, 15, 2, 0x000000, 0xFFFFFF, 1);
            dc.setColor(0xFFFFFF, Graphics.COLOR_TRANSPARENT);
            dc.drawText(msx + (mSlotW / 2), mSlotY + 7, fMicro, msVal, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }
        return 62;
    }

    (:typecheck(false))
    function drawScreen1HeaderColor(
        dc as Graphics.Dc,
        w as Lang.Number,
        s as Lang.Float,
        ptsStr as Lang.String,
        slotCount as Lang.Number,
        microH as Lang.Number
    ) as Lang.Number {
        var fMicro = getUiFont(1, Graphics.FONT_XTINY);
        var cx = w / 2;
        var strokePx = (w >= 340) ? 2 : 1;
        var logoTopY = (19.0 * s).toNumber();
        var logoBottomY = logoTopY + (11.0 * s).toNumber();
        var logoResC = mApp.isBootSkipped("U_LOGO") ? null : mUiAssets[0];
        var drewLogoC = false;
        if (logoResC != null) {
            bootMark("U_LOGO");
            try {
                dc.drawBitmap(cx - (logoResC.getWidth() / 2), logoTopY, logoResC);
                logoBottomY = logoTopY + logoResC.getHeight();
                drewLogoC = true;
            } catch (ex) {
                drewLogoC = false;
            }
            bootMark(mDrawStage);
        }
        if (!drewLogoC) {
            dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
            dc.drawText(cx, logoTopY + (5.0 * s).toNumber(), fMicro, "ARCHERY 101010", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }

        var barY = logoBottomY + (3.5 * s).toNumber();
        var barH = (16.5 * s).toNumber();
        if (barH < (microH + 2)) { barH = microH + 2; }

        var ptsLabel = ptsStr;
        var ptsTagW = dc.getTextWidthInPixels(ptsLabel, fMicro) + (9.0 * s).toNumber();
        if (ptsTagW > (68.0 * s).toNumber()) {
            ptsLabel = tr("T", "E") + currentEnd.toString() + "·" + totalScore.toString();
            ptsTagW = dc.getTextWidthInPixels(ptsLabel, fMicro) + (8.0 * s).toNumber();
        }

        var barGap = (4.0 * s).toNumber();
        if (barGap < 2) { barGap = 2; }
        var sGap = (2.5 * s).toNumber();
        if (sGap < 2) { sGap = 2; }

        var slotsAvailW = (158.0 * s).toNumber() - ptsTagW - barGap;
        var slotW = (slotsAvailW - ((slotCount - 1) * sGap)) / slotCount;
        var maxSlotW = (22.0 * s).toNumber();
        if (slotW > maxSlotW) { slotW = maxSlotW; }
        if (slotW < 10) { slotW = 10; }

        var totalBarW = ptsTagW + barGap + (slotCount * slotW) + ((slotCount - 1) * sGap);
        var barStartX = cx - (totalBarW / 2);

        $.drawCrispBox(
            dc,
            barStartX,
            barY,
            ptsTagW,
            barH,
            barH / 2,
            isPadCursorActive ? 0x121106 : 0x050D17,
            isPadCursorActive ? 0xFFE500 : 0x00A8F3,
            strokePx
        );
        dc.setColor(isPadCursorActive ? 0xFFE500 : Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(barStartX + (ptsTagW / 2), barY + (barH / 2), fMicro, ptsLabel, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        var slotsStartX = barStartX + ptsTagW + barGap;
        for (var si = 0; si < slotCount; si++) {
            var sx = slotsStartX + si * (slotW + sGap);
            var hasVal = (si < currentEndArrows.size());
            var sVal = hasVal ? currentEndArrows[si] : "-";
            var sBorder = hasVal
                ? ((sVal.equals("X") || sVal.equals("10") || sVal.equals("9")) ? 0xFFE500 : ((sVal.equals("8") || sVal.equals("7")) ? 0xFF1E1E : ((sVal.equals("6") || sVal.equals("5")) ? 0x00A8F3 : 0x94A3B8)))
                : 0x334155;
            var sTxtCol = hasVal ? ((sVal.equals("X") || sVal.equals("10") || sVal.equals("9")) ? 0xFFE500 : Graphics.COLOR_WHITE) : 0x64748B;
            $.drawCrispBox(dc, sx, barY, slotW, barH, (3.8 * s).toNumber(), 0x07090E, sBorder, 1);
            dc.setColor(sTxtCol, Graphics.COLOR_TRANSPARENT);
            dc.drawText(sx + (slotW / 2), barY + (barH / 2), fMicro, sVal, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }
        return barY + barH + (4.2 * s).toNumber();
    }

    (:typecheck(false))
    function drawScreen1Scorepad(
        dc as Graphics.Dc,
        w as Lang.Number,
        h as Lang.Number,
        s as Lang.Float,
        isMono as Lang.Boolean
    ) as Void {
        var fMicro = getUiFont(1, Graphics.FONT_XTINY);
        var fLabel = getUiFont(2, Graphics.FONT_XTINY);
        var fValue = getUiFont(3, Graphics.FONT_SMALL);
        var cx = w / 2;
        var strokePx = (w >= 340) ? 2 : 1;
        var isCompactMono = (h <= 160);
        var microH = dc.getFontHeight(fMicro);
        var slotCount = (arrowsPerEnd < 6) ? arrowsPerEnd : 6;
        if (slotCount < 1) { slotCount = 6; }
        var endTagPrefix = tr("T", "E");
        var ptsStr = isPadCursorActive
            ? ("< " + endTagPrefix + currentEnd.toString() + "·" + totalScore.toString() + " >")
            : ((!isTouchScreen && currentEndArrows.size() == 0)
                ? ("OK·" + endTagPrefix + currentEnd.toString() + "·" + totalScore.toString())
                : (endTagPrefix + currentEnd.toString() + "·" + totalScore.toString() + "P"));

        var kStartY = isMono
            ? drawScreen1HeaderMono(dc, w, ptsStr, slotCount)
            : drawScreen1HeaderColor(dc, w, s, ptsStr, slotCount, microH);

        var actH = isMono ? (isCompactMono ? 19 : 21) : (26.0 * s).toNumber();
        if (!isMono && actH < (microH + 4)) { actH = microH + 4; }
        var actY = h - (isMono ? 13 : (33.0 * s).toNumber()) - actH;

        var padW = isMono ? (w - 12) : (190.0 * s).toNumber();
        var kGap = isMono ? 2 : (4.0 * s).toNumber();
        if (kGap < 2) { kGap = 2; }
        var gridAvailH = (actY - (isMono ? 3 : (4.2 * s).toNumber())) - kStartY;
        var keyW = (padW - (3 * kGap)) / 4;
        var keyH = (gridAvailH - (2 * kGap)) / 3;
        var minKeyH = isMono ? 17 : (18.0 * s).toNumber();
        if (keyH < minKeyH) { keyH = minKeyH; }
        var kStartX = cx - (padW / 2);

        mLayoutBox[2] = kStartX;
        mLayoutBox[3] = kStartY;
        mLayoutBox[4] = keyW;
        mLayoutBox[5] = keyH;
        mLayoutBox[6] = kGap;
        mLayoutBox[7] = actY;
        mLayoutBox[8] = actH;

        for (var k = 0; k < 12; k++) {
            var kx = kStartX + (k % 4) * (keyW + kGap);
            var ky = kStartY + (k / 4) * (keyH + kGap);
            var isSel = isPadCursorActive && (k == selectedScoreIdx);
            var bgCol = isMono
                ? (isSel ? 0xFFFFFF : 0x000000)
                : (isSel ? 0x1E293B : ((k < 3) ? 0x121107 : ((k < 5) ? 0x160708 : ((k < 7) ? 0x061320 : 0x0B0E15))));
            var borderCol = isMono
                ? 0xFFFFFF
                : (isSel ? 0xFFFFFF : ((k < 3) ? 0xFFE500 : ((k < 5) ? 0xFF1E1E : ((k < 7) ? 0x00A8F3 : 0x475569))));
            var txtCol = isMono
                ? (isSel ? 0x000000 : 0xFFFFFF)
                : (isSel ? 0xFFFFFF : ((k < 3) ? 0xFFE500 : ((k == 11) ? 0xCBD5E1 : Graphics.COLOR_WHITE)));
            $.drawCrispBox(dc, kx, ky, keyW, keyH, isMono ? 3 : (6.5 * s).toNumber(), bgCol, borderCol, (!isMono && isSel) ? (strokePx + 1) : strokePx);
            var keyFont = $.pickFittingFont(dc, scoreLabels[k], keyW - 4, fValue, fLabel, fMicro);
            dc.setColor(txtCol, Graphics.COLOR_TRANSPARENT);
            dc.drawText(kx + (keyW / 2), ky + (keyH / 2), keyFont, scoreLabels[k], Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }

        var actGap = isMono ? 5 : (6.0 * s).toNumber();
        var actWTotal = isMono ? (w - 14) : (158.0 * s).toNumber();
        var actStartX = cx - (actWTotal / 2);
        var actW = (actWTotal - actGap) / 2;

        var selDel = isPadCursorActive && (selectedScoreIdx == 12);
        $.drawCrispBox(
            dc,
            actStartX,
            actY,
            actW,
            actH,
            actH / 2,
            isMono ? (selDel ? 0xFFFFFF : 0x000000) : (selDel ? 0x260709 : 0x0B0E15),
            isMono ? 0xFFFFFF : (selDel ? 0xFFFFFF : 0x475569),
            (!isMono && selDel) ? (strokePx + 1) : strokePx
        );
        dc.setColor((isMono && selDel) ? 0x000000 : Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(actStartX + (actW / 2), actY + (actH / 2), fMicro, tr("BORRAR", "DEL"), Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        var selNext = isPadCursorActive && (selectedScoreIdx == 13);
        var nextFull = tr("SIG. TANDA", "NEXT END");
        var nextLbl = (dc.getTextWidthInPixels(nextFull, fMicro) <= (actW - 8)) ? nextFull : tr("SIG.", "NEXT");
        var nextX = actStartX + actW + actGap;
        $.drawCrispBox(
            dc,
            nextX,
            actY,
            actW,
            actH,
            actH / 2,
            isMono ? (selNext ? 0xFFFFFF : 0x000000) : (selNext ? 0x0B253C : 0x061523),
            isMono ? 0xFFFFFF : (selNext ? 0xFFFFFF : 0x00A8F3),
            (!isMono && selNext) ? (strokePx + 1) : strokePx
        );
        dc.setColor((isMono && selNext) ? 0x000000 : Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(nextX + (actW / 2), actY + (actH / 2), fMicro, nextLbl, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    (:typecheck(false))
    function drawScreen2Biometrics(
        dc as Graphics.Dc,
        w as Lang.Number,
        h as Lang.Number,
        s as Lang.Float,
        isMono as Lang.Boolean
    ) as Void {
        var fMicro = getUiFont(1, Graphics.FONT_XTINY);
        var fLabel = getUiFont(2, Graphics.FONT_XTINY);
        var fValue = getUiFont(3, Graphics.FONT_SMALL);
        var cx = w / 2;
        var strokePx = (w >= 340) ? 2 : 1;
        var isCompactMono = (h <= 160);

        drawArchery101010Header(dc, w, h, s, tr("BIOMETRÍA", "BIOMETRICS"), false, isMono);

        var cardW = isMono ? (w - 12) : (164.0 * s).toNumber();
        var cardH = isMono ? (isCompactMono ? 34 : 38) : (44.0 * s).toNumber();
        var cardX = cx - (cardW / 2);
        var card1Y = isMono ? 62 : (68.0 * s).toNumber();
        var card2Y = isMono ? (card1Y + cardH + 3) : (119.0 * s).toNumber();
        var innerMaxW = cardW - 10;

        $.drawCrispBox(dc, cardX, card1Y, cardW, cardH, isMono ? 5 : (9.0 * s).toNumber(), isMono ? 0x000000 : 0x07090E, isMono ? 0xFFFFFF : 0x00A8F3, strokePx);
        var distHdrFull = tr("DISTANCIA · ", "DISTANCE · ") + stepsCount.toString() + tr(" PASOS", " STEPS");
        var distHdr = (dc.getTextWidthInPixels(distHdrFull, fMicro) <= innerMaxW) ? distHdrFull : (stepsCount.toString() + tr(" PASOS", " STEPS"));
        dc.setColor(isMono ? 0xFFFFFF : 0x94A3B8, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, card1Y + (isMono ? 10 : (13.0 * s).toNumber()), fMicro, distHdr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        var walkedDualStr = $.formatWalkedDual(distanceWalkedM, isImperial);
        var distFont = $.pickFittingFont(dc, walkedDualStr, innerMaxW, fValue, fLabel, fMicro);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, card1Y + (isMono ? (cardH - 11) : (30.0 * s).toNumber()), distFont, walkedDualStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        $.drawCrispBox(dc, cardX, card2Y, cardW, cardH, isMono ? 5 : (9.0 * s).toNumber(), isMono ? 0x000000 : 0x07090E, isMono ? 0xFFFFFF : 0xFF1E1E, strokePx);
        dc.setColor(isMono ? 0xFFFFFF : 0x94A3B8, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, card2Y + (isMono ? 10 : (13.0 * s).toNumber()), fMicro, tr("ENERGÍA", "ENERGY"), Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        var kcalStr = activeKcal.toString() + " kcal";
        var kcalFont = $.pickFittingFont(dc, kcalStr, innerMaxW, fValue, fLabel, fMicro);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, card2Y + (isMono ? (cardH - 11) : (30.0 * s).toNumber()), kcalFont, kcalStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        var bioFootFull = (heartRateBpm >= 35)
            ? (heartRateBpm.toString() + " BPM · " + arrowsCount.toString() + tr(" FLECHAS", " ARROWS"))
            : (arrowsCount.toString() + tr(" FLECHAS · ", " ARROWS · ") + bowPoundageLbs.toString() + " LBS");
        var bioFootShort = (heartRateBpm >= 35)
            ? (heartRateBpm.toString() + " BPM · " + arrowsCount.toString() + tr(" FL", " AR"))
            : (arrowsCount.toString() + tr(" FL · ", " AR · ") + bowPoundageLbs.toString() + " LBS");
        var bioFoot = (dc.getTextWidthInPixels(bioFootFull, fMicro) <= innerMaxW) ? bioFootFull : bioFootShort;
        var bioFootY = isMono ? (card2Y + cardH + (isCompactMono ? 8 : 11)) : (177.0 * s).toNumber();
        dc.setColor(isMono ? 0xFFFFFF : 0x94A3B8, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, bioFootY, fMicro, bioFoot, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    (:typecheck(false))
    function drawScreen3Summary(
        dc as Graphics.Dc,
        w as Lang.Number,
        h as Lang.Number,
        s as Lang.Float,
        isMono as Lang.Boolean,
        now as Lang.Number
    ) as Void {
        var fMicro = getUiFont(1, Graphics.FONT_XTINY);
        var fLabel = getUiFont(2, Graphics.FONT_XTINY);
        var fValue = getUiFont(3, Graphics.FONT_SMALL);
        var cx = w / 2;
        var strokePx = (w >= 340) ? 2 : 1;
        var isCompactMono = (h <= 160);
        var isConnectedNow = (isCloudSynced || isBleConnected);
        var maxPillTxtW = isMono ? (w - 76) : (152.0 * s).toNumber();

        var justSaved = (lastSavedFeedbackMs > 0) && (now < lastSavedFeedbackMs);
        var warnUnlinked = (mFinishWarnUntilMs > 0) && (now < mFinishWarnUntilMs);
        var confirmFinishArmed = (mConfirmFinishUntilMs > 0) && (now < mConfirmFinishUntilMs);
        var confirmResetArmed = (mConfirmResetUntilMs > 0) && (now < mConfirmResetUntilMs);

        var sumStatus = warnUnlinked
            ? (isMono ? tr("VINCULA APP", "LINK APP") : tr("VINCULA ANTES DE BORRAR", "LINK BEFORE SAVING"))
            : (confirmFinishArmed
                ? (isMono ? tr("CONFIRMAR", "CONFIRM") : tr("CONFIRMAR GUARDAR", "CONFIRM SAVE"))
                : (confirmResetArmed
                    ? (isMono ? tr("CONFIRMAR", "CONFIRM") : tr("CONFIRMAR NUEVA", "CONFIRM RESET"))
                    : (justSaved
                        ? tr("ENVIADO", "SAVED")
                        : (isConnectedNow ? tr("RESUMEN · SYNC", "SUMMARY · SYNC") : tr("RESUMEN", "SUMMARY")))));
        if (dc.getTextWidthInPixels(sumStatus, fMicro) > maxPillTxtW) {
            sumStatus = warnUnlinked
                ? tr("VINCULA ANTES", "LINK FIRST")
                : (confirmFinishArmed ? tr("CONFIRMAR", "CONFIRM") : tr("RESUMEN", "SUMMARY"));
        }
        drawArchery101010Header(dc, w, h, s, sumStatus, false, isMono);

        var sumW = isMono ? (w - 12) : (164.0 * s).toNumber();
        var sumX = cx - (sumW / 2);
        var sumY = isMono ? 62 : (70.0 * s).toNumber();
        var sumH = isMono ? (isCompactMono ? 55 : 62) : (72.0 * s).toNumber();
        var halfW = (sumW / 2) - 6;
        var leftColCx = sumX + (sumW / 4);
        var rightColCx = sumX + ((sumW * 3) / 4);

        $.drawCrispBox(dc, sumX, sumY, sumW, sumH, isMono ? 5 : (10.0 * s).toNumber(), isMono ? 0x000000 : 0x07090E, isMono ? 0xFFFFFF : (isConnectedNow ? 0x00A8F3 : 0xFFE500), strokePx);

        dc.setColor(isMono ? 0xFFFFFF : 0x94A3B8, Graphics.COLOR_TRANSPARENT);
        dc.drawText(leftColCx, sumY + (isMono ? 10 : (12.0 * s).toNumber()), fMicro, tr("FLECHAS", "ARROWS"), Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.drawText(rightColCx, sumY + (isMono ? 10 : (12.0 * s).toNumber()), fMicro, tr("PUNTAJE", "SCORE"), Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        var arrValStr = arrowsCount.toString();
        var arrFont = $.pickFittingFont(dc, arrValStr, halfW, fValue, fLabel, fMicro);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(leftColCx, sumY + (isMono ? 25 : (30.0 * s).toNumber()), arrFont, arrValStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        var ptsValStr = totalScore.toString();
        var ptsFont = $.pickFittingFont(dc, ptsValStr, halfW, fValue, fLabel, fMicro);
        dc.setColor(isMono ? 0xFFFFFF : 0xFFE500, Graphics.COLOR_TRANSPARENT);
        dc.drawText(rightColCx, sumY + (isMono ? 25 : (30.0 * s).toNumber()), ptsFont, ptsValStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        var divY = sumY + (isMono ? 37 : (45.0 * s).toNumber());
        dc.setColor(isMono ? 0xFFFFFF : 0x1E293B, Graphics.COLOR_TRANSPARENT);
        dc.drawLine(cx, sumY + 6, cx, divY - 3);
        dc.drawLine(sumX + 8, divY, sumX + sumW - 8, divY);

        var line2 = warnUnlinked
            ? tr("VINCULA ANTES DE BORRAR", "LINK BEFORE SAVING")
            : ($.formatWalkedPrimary(distanceWalkedM, isImperial) + " · " + activeKcal.toString() + " kcal");
        dc.setColor(isMono ? 0xFFFFFF : (warnUnlinked ? 0xFF1E1E : Graphics.COLOR_WHITE), Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, sumY + (isMono ? (sumH - 9) : (58.0 * s).toNumber()), fMicro, line2, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        var ctaTotalW = isMono ? (w - 14) : (158.0 * s).toNumber();
        var ctaGap = isMono ? 5 : (6.0 * s).toNumber();
        var ctaBtnW = (ctaTotalW - ctaGap) / 2;
        var ctaH = isMono ? (isCompactMono ? 20 : 23) : (26.0 * s).toNumber();
        var ctaStartX = cx - (ctaTotalW / 2);
        var ctaY = isMono ? (sumY + sumH + 4) : (152.0 * s).toNumber();
        mLayoutBox[9] = ctaY;
        mLayoutBox[10] = ctaH;

        var rstLbl = confirmResetArmed ? tr("CONFIRMAR", "CONFIRM") : tr("NUEVA", "RESET");
        $.drawCrispBox(
            dc,
            ctaStartX,
            ctaY,
            ctaBtnW,
            ctaH,
            ctaH / 2,
            isMono ? (confirmResetArmed ? 0xFFFFFF : 0x000000) : (confirmResetArmed ? 0x260709 : 0x0B0E15),
            isMono ? 0xFFFFFF : (confirmResetArmed ? 0xFF1E1E : 0x475569),
            strokePx
        );
        dc.setColor((isMono && confirmResetArmed) ? 0x000000 : Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(ctaStartX + (ctaBtnW / 2), ctaY + (ctaH / 2), fMicro, rstLbl, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        var saveBtnX = ctaStartX + ctaBtnW + ctaGap;
        var saveFullLbl = confirmFinishArmed ? tr("CONFIRMAR GUARDAR", "CONFIRM SAVE") : (justSaved ? tr("ENVIADO", "SAVED") : tr("GUARDAR", "SAVE"));
        if (dc.getTextWidthInPixels(saveFullLbl, fMicro) > (ctaBtnW - 6)) {
            saveFullLbl = confirmFinishArmed ? tr("CONFIRMAR", "CONFIRM") : (justSaved ? tr("ENVIADO", "SAVED") : tr("GUARDAR", "SAVE"));
        }
        var saveInv = isMono && (confirmFinishArmed || justSaved);
        $.drawCrispBox(
            dc,
            saveBtnX,
            ctaY,
            ctaBtnW,
            ctaH,
            ctaH / 2,
            isMono ? (saveInv ? 0xFFFFFF : 0x000000) : (confirmFinishArmed ? 0x151105 : 0x061523),
            isMono ? 0xFFFFFF : ((confirmFinishArmed || justSaved) ? 0xFFE500 : 0x00A8F3),
            strokePx
        );
        dc.setColor(saveInv ? 0x000000 : Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(saveBtnX + (ctaBtnW / 2), ctaY + (ctaH / 2), fMicro, saveFullLbl, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    (:typecheck(false))
    function drawScreen4Pairing(
        dc as Graphics.Dc,
        w as Lang.Number,
        h as Lang.Number,
        s as Lang.Float,
        isMono as Lang.Boolean
    ) as Void {
        var fMicro = getUiFont(1, Graphics.FONT_XTINY);
        var fValue = getUiFont(3, Graphics.FONT_SMALL);
        var cx = w / 2;
        var strokePx = (w >= 340) ? 2 : 1;
        var isCompactMono = (h <= 160);
        var maxPillTxtW = isMono ? (w - 76) : (160.0 * s).toNumber();

        if (!$.isValidSessionToken(mCloudSessionToken) && !hasPairingCode) {
            generateFreshWatchLinkCode();
        }
        if (!$.isValidSessionToken(mCloudSessionToken) && !mLinkReqPublished && !mLinkReqInFlight) {
            publishWatchLinkRequest();
        }

        var pairHeader = isCloudSynced
            ? tr("VINCULADO · LIVE", "SYNCED · LIVE")
            : (mCloudErrorState.equals("NO_BLE")
                ? tr("SIN TELÉFONO BLE", "NO PHONE BLE")
                : (mLinkReqInFlight && !mLinkReqPublished
                    ? tr("PREPARANDO", "PREPARING")
                    : tr("INGRESA EN CELULAR", "ENTER ON PHONE")));

        if (dc.getTextWidthInPixels(pairHeader, fMicro) > maxPillTxtW) {
            pairHeader = isCloudSynced
                ? tr("VINCULADO", "SYNCED")
                : (mCloudErrorState.equals("NO_BLE")
                    ? tr("SIN BLE", "NO BLE")
                    : tr("EN CELULAR", "ON PHONE"));
        }
        drawArchery101010Header(dc, w, h, s, pairHeader, isCloudSynced, isMono);

        // 3 XL crisp digits shown cleanly so the user types them on the phone (zero watch typing!)
        var dBoxW = isMono ? (isCompactMono ? 38 : 44) : (46.0 * s).toNumber();
        var dBoxH = isMono ? (isCompactMono ? 34 : 38) : (52.0 * s).toNumber();
        var dGap = isMono ? 7 : (9.0 * s).toNumber();
        var dTotalW = (dBoxW * 3) + (dGap * 2);
        var dStartX = cx - (dTotalW / 2);
        var dStartY = isMono ? 62 : (72.0 * s).toNumber();

        for (var di = 0; di < 3; di++) {
            var dx = dStartX + di * (dBoxW + dGap);
            var dFill = isMono ? 0x000000 : (isCloudSynced ? 0x051810 : 0x0B0E15);
            var dBorder = isMono ? 0xFFFFFF : (isCloudSynced ? 0x00C853 : 0xFFE500);
            var dTxtCol = isMono ? 0xFFFFFF : (isCloudSynced ? Graphics.COLOR_WHITE : 0xFFE500);
            $.drawCrispBox(dc, dx, dStartY, dBoxW, dBoxH, isMono ? 4 : (8.0 * s).toNumber(), dFill, dBorder, strokePx);
            dc.setColor(dTxtCol, Graphics.COLOR_TRANSPARENT);
            dc.drawText(dx + (dBoxW / 2), dStartY + (dBoxH / 2), fValue, pairingDigits[di].toString(), Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }

        // Concise 1-line guide + visible firmware build tag under digits so user can verify version on wrist
        var hintY = isMono ? (dStartY + dBoxH + 10) : (136.0 * s).toNumber();
        var hintTxt = isCloudSynced
            ? tr("EN VIVO · " + $.APP_VER_LABEL, "LIVE · " + $.APP_VER_LABEL)
            : (mCloudErrorState.equals("NO_BLE")
                ? tr("CONECTA BLUETOOTH", "CONNECT BLUETOOTH")
                : tr("APP CELULAR · " + $.APP_VER_LABEL, "PHONE APP · " + $.APP_VER_LABEL));
        if (dc.getTextWidthInPixels(hintTxt, fMicro) > (w - 14)) {
            hintTxt = isCloudSynced ? ("LIVE · " + $.APP_VER_LABEL) : $.APP_VER_LABEL;
        }
        dc.setColor(isMono ? 0xFFFFFF : (isCloudSynced ? 0x00C853 : 0xCBD5E1), Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, hintY, fMicro, hintTxt, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        // Single clean bottom CTA: SINCRONIZAR (when linked) or NUEVO CÓDIGO (when waiting/retry)
        var saveW = isMono ? (w - 20) : (152.0 * s).toNumber();
        var saveH = isMono ? (isCompactMono ? 22 : 24) : (28.0 * s).toNumber();
        var saveX = cx - (saveW / 2);
        var saveY = isMono ? (hintY + 12) : (154.0 * s).toNumber();
        mLayoutBox[11] = saveY;
        mLayoutBox[12] = saveH;

        var saveLbl = isCloudSynced
            ? tr("SINCRONIZAR", "SYNC NOW")
            : tr("NUEVO CÓDIGO", "NEW CODE");
        var isErrCta = !isCloudSynced && mCloudErrorState.equals("NO_BLE");
        var saveInv4 = isMono && isCloudSynced;
        $.drawCrispBox(
            dc,
            saveX,
            saveY,
            saveW,
            saveH,
            saveH / 2,
            isMono ? (saveInv4 ? 0xFFFFFF : 0x000000) : (isErrCta ? 0x220709 : 0x061523),
            isMono ? 0xFFFFFF : (isErrCta ? 0xFF1E1E : (isCloudSynced ? 0x00C853 : 0x00A8F3)),
            strokePx
        );
        dc.setColor(saveInv4 ? 0x000000 : Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, saveY + (saveH / 2), fMicro, saveLbl, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    (:typecheck(false))
    function drawMainScreen(dc as Graphics.Dc) as Void {
        recalculateMetrics();
        var now = System.getTimer();
        var w = dc.getWidth();
        var h = dc.getHeight();
        mLayoutBox[0] = w;
        mLayoutBox[1] = h;
        var minDim = (w < h) ? w : h;
        var isMono = (w <= 180 || h <= 180);
        var s = minDim / 240.0;

        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
        dc.clear();

        if (screenIdx == 0) {
            drawScreen4Pairing(dc, w, h, s, isMono);
        } else if (screenIdx == 1 && analysisMode) {
            drawScreen0Analysis(dc, w, h, s, isMono, now);
        } else if (screenIdx == 1) {
            drawScreen0Counter(dc, w, h, s, isMono, now);
        } else if (screenIdx == 2) {
            drawScreen1Scorepad(dc, w, h, s, isMono);
        } else if (screenIdx == 3) {
            drawScreen2Biometrics(dc, w, h, s, isMono);
        } else {
            drawScreen3Summary(dc, w, h, s, isMono, now);
        }

        $.drawPagerDots(dc, w, h, s, isMono, screenIdx);
    }
}

// =============================================================================
// Stateless Module-Level Helpers (keeps Archery101010WatchView < 200 CLASSDEF entries across CIQ 3.x-8.x)
// =============================================================================

const APP_VER_LABEL = "v2.204";

function scorePointsForLabel(val as Lang.String) as Lang.Number {
    if (val.equals("X") || val.equals("10")) {
        return 10;
    }
    if (val.equals("M")) {
        return 0;
    }
    var parsed = val.toNumber();
    return (parsed != null) ? parsed : 0;
}

function drawPagerDots(dc as Graphics.Dc, w as Lang.Number, h as Lang.Number, s as Lang.Float, isMono as Lang.Boolean, activeIdx as Lang.Number) as Void {
    var cx = w / 2;
    var dotY = isMono ? (h - 6) : (h - (15.0 * s).toNumber());
    var activeW = isMono ? 10 : (11.0 * s).toNumber();
    var inactiveW = isMono ? 4 : (4.0 * s).toNumber();
    var dotH = isMono ? 4 : (4.0 * s).toNumber();
    var gap = isMono ? 4 : (4.0 * s).toNumber();
    var totalW = activeW + (4 * inactiveW) + (4 * gap);
    var curX = cx - (totalW / 2);

    for (var i = 0; i < 5; i++) {
        var itemW = (i == activeIdx) ? activeW : inactiveW;
        if (isMono) {
            dc.setColor(0xFFFFFF, Graphics.COLOR_TRANSPARENT);
            if (i == activeIdx) {
                dc.fillRectangle(curX, dotY - (dotH / 2), itemW, dotH);
            } else {
                dc.drawRectangle(curX, dotY - (dotH / 2), itemW, dotH);
            }
        } else {
            dc.setColor((i == activeIdx) ? 0x00A8F3 : 0x334155, Graphics.COLOR_TRANSPARENT);
            dc.fillRoundedRectangle(curX, dotY - (dotH / 2), itemW, dotH, dotH / 2);
        }
        curX = curX + itemW + gap;
    }
}

function isValidPairingCode(code as Lang.String) as Lang.Boolean {
    if (code.length() != 3) {
        return false;
    }
    var bytes = code.toUtf8Array();
    if (bytes.size() != 3) {
        return false;
    }
    for (var i = 0; i < 3; i++) {
        var n = bytes[i];
        if (n < 48 || n > 57) {
            return false;
        }
    }
    return true;
}

function parsePairingDigitsIntoArray(codeStr as Lang.String, outDigits as Lang.Array<Lang.Number>) as Void {
    var bytes = codeStr.toUtf8Array();
    if (bytes.size() != 3 || outDigits.size() < 3) {
        return;
    }
    for (var i = 0; i < 3; i++) {
        var d = bytes[i] - 48;
        outDigits[i] = (d >= 0 && d <= 9) ? d : 0;
    }
}

function isValidSessionToken(tok as Lang.String) as Lang.Boolean {
    var len = tok.length();
    if (len < 32 || len > 64) {
        return false;
    }
    var bytes = tok.toUtf8Array();
    if (bytes.size() != len) {
        return false;
    }
    for (var i = 0; i < len; i++) {
        var c = bytes[i];
        var ok = (c >= 48 && c <= 57)
            || (c >= 65 && c <= 90)
            || (c >= 97 && c <= 122)
            || (c == 95)
            || (c == 45);
        if (!ok) {
            return false;
        }
    }
    return true;
}

function clampInt(val as Lang.Number, minV as Lang.Number, maxV as Lang.Number) as Lang.Number {
    if (val < minV) { return minV; }
    if (val > maxV) { return maxV; }
    return val;
}

function formatWalkedMetric(meters as Lang.Number) as Lang.String {
    var safeM = (meters >= 0) ? meters : 0;
    if (safeM >= 1000) {
        var hundKm = (safeM * 100 + 500) / 1000;
        var kmW = hundKm / 100;
        var kmF = hundKm % 100;
        return kmW.toString() + "." + ((kmF < 10) ? "0" : "") + kmF.toString() + " km";
    }
    return safeM.toString() + " m";
}

function formatWalkedImperial(meters as Lang.Number) as Lang.String {
    var safeM = (meters >= 0) ? meters : 0;
    var hundMi = ((safeM * 100.0) / 1609.344 + 0.5).toNumber();
    if (hundMi >= 10) {
        var miW = hundMi / 100;
        var miF = hundMi % 100;
        return miW.toString() + "." + ((miF < 10) ? "0" : "") + miF.toString() + " mi";
    }
    var ftVal = (safeM * 3.28084 + 0.5).toNumber();
    return ftVal.toString() + " ft";
}

function formatWalkedPrimary(meters as Lang.Number, isImperial as Lang.Boolean) as Lang.String {
    return isImperial ? formatWalkedImperial(meters) : formatWalkedMetric(meters);
}

function formatWalkedDual(meters as Lang.Number, isImperial as Lang.Boolean) as Lang.String {
    var mStr = formatWalkedMetric(meters);
    var iStr = formatWalkedImperial(meters);
    return isImperial ? (iStr + " · " + mStr) : (mStr + " · " + iStr);
}

function fmtMilli3(val as Lang.Float) as Lang.String {
    var clamped = val;
    if (clamped > 1.08) { clamped = 1.08; }
    if (clamped < -1.08) { clamped = -1.08; }
    var neg = (clamped < 0.0);
    var absVal = neg ? -clamped : clamped;
    var scaled = (absVal * 1000.0 + 0.5).toNumber();
    var whole = scaled / 1000;
    var frac = scaled % 1000;
    var pad = (frac < 10) ? "00" : ((frac < 100) ? "0" : "");
    return (neg ? "-" : "") + whole.toString() + "." + pad + frac.toString();
}

function fmtTenths1(val as Lang.Float) as Lang.String {
    var safe = (val >= 0.0) ? val : 0.0;
    var scaled = (safe * 10.0 + 0.5).toNumber();
    return (scaled / 10).toString() + "." + (scaled % 10).toString();
}

function buildSampledPolylineJson(
    nxArr as Lang.Array<Lang.Float>,
    nyArr as Lang.Array<Lang.Float>,
    fromIdx as Lang.Number,
    span as Lang.Number,
    maxSteps as Lang.Number,
    effCount as Lang.Number
) as Lang.String {
    var safeSpan = (span >= 1) ? span : 1;
    var steps = (safeSpan >= maxSteps) ? maxSteps : (safeSpan + 1);
    if (steps < 2) { steps = 2; }
    var out = "[";
    for (var i = 0; i < steps; i++) {
        var srcIdx = fromIdx + ((i * safeSpan) / (steps - 1));
        if (srcIdx >= effCount) { srcIdx = effCount - 1; }
        if (i > 0) { out = out + ","; }
        out = out + "[" + fmtMilli3(nxArr[srcIdx]) + "," + fmtMilli3(nyArr[srcIdx]) + "]";
    }
    return out + "]";
}

(:typecheck(false))
function extractFsInt(fields, key as Lang.String, fallback as Lang.Number) as Lang.Number {
    if (!fields.hasKey(key) || fields[key] == null) {
        return fallback;
    }
    var node = fields[key];
    if (!(node instanceof Lang.Dictionary)) {
        return fallback;
    }
    if (node.hasKey("integerValue") && node["integerValue"] != null) {
        var n = node["integerValue"].toNumber();
        return (n != null) ? n : fallback;
    }
    if (node.hasKey("doubleValue") && node["doubleValue"] != null) {
        var dn = node["doubleValue"].toNumber();
        return (dn != null) ? dn : fallback;
    }
    return fallback;
}

(:typecheck(false))
function extractFsLong(fields, key as Lang.String, fallback as Lang.Long) as Lang.Long {
    if (!fields.hasKey(key) || fields[key] == null) {
        return fallback;
    }
    var node = fields[key];
    if (!(node instanceof Lang.Dictionary)) {
        return fallback;
    }
    if (node.hasKey("integerValue") && node["integerValue"] != null) {
        var s = node["integerValue"].toString();
        var parsed = parsePositiveLongFromChars(s, 0);
        return (parsed != null) ? parsed : fallback;
    }
    return fallback;
}

(:typecheck(false))
function extractFsString(fields, key as Lang.String, fallback as Lang.String) as Lang.String {
    if (!fields.hasKey(key) || fields[key] == null) {
        return fallback;
    }
    var node = fields[key];
    if ((node instanceof Lang.Dictionary) && node.hasKey("stringValue") && node["stringValue"] != null) {
        return node["stringValue"].toString();
    }
    return fallback;
}

(:typecheck(false))
function extractFsBool(fields, key as Lang.String, fallback as Lang.Boolean) as Lang.Boolean {
    if (!fields.hasKey(key) || fields[key] == null) {
        return fallback;
    }
    var node = fields[key];
    if ((node instanceof Lang.Dictionary) && node.hasKey("booleanValue") && node["booleanValue"] != null) {
        return (node["booleanValue"] == true);
    }
    return fallback;
}

function parsePositiveLongFromChars(str as Lang.String, startIdx as Lang.Number) as Lang.Long? {
    var sub = (startIdx > 0)
        ? ((startIdx < str.length()) ? str.substring(startIdx, (startIdx + 48 < str.length()) ? (startIdx + 48) : str.length()) : "")
        : ((str.length() > 48) ? str.substring(0, 48) : str);
    if (sub == null || sub.length() == 0) {
        return null;
    }
    var bytes = sub.toUtf8Array();
    var n = bytes.size();
    var i = 0;
    while (i < n) {
        var ch = bytes[i];
        if (ch == 32 || ch == 58) {
            i = i + 1;
        } else {
            break;
        }
    }
    var digits = 0;
    var acc = 0l;
    while (i < n) {
        var d = bytes[i];
        if (d >= 48 && d <= 57) {
            acc = (acc * 10l) + (d - 48).toLong();
            digits = digits + 1;
            i = i + 1;
        } else {
            break;
        }
    }
    return (digits > 0) ? acc : null;
}

function extractJsonLong(jsonStr as Lang.String, keyPattern as Lang.String) as Lang.Long? {
    var idx = jsonStr.find(keyPattern);
    if (idx == null) {
        return null;
    }
    return parsePositiveLongFromChars(jsonStr, idx + keyPattern.length());
}

function parseSignedFloatFromBytes(bytes as Lang.Array<Lang.Number>, startIdx as Lang.Number) as Lang.Array? {
    var n = bytes.size();
    var i = startIdx;
    while (i < n) {
        var ch = bytes[i];
        if (ch == 32 || ch == 58 || ch == 91 || ch == 44) {
            i = i + 1;
        } else {
            break;
        }
    }
    var neg = false;
    if (i < n && bytes[i] == 45) {
        neg = true;
        i = i + 1;
    } else if (i < n && bytes[i] == 43) {
        i = i + 1;
    }
    var digits = 0;
    var val = 0.0;
    while (i < n) {
        var d = bytes[i];
        if (d >= 48 && d <= 57) {
            val = (val * 10.0) + (d - 48).toFloat();
            digits = digits + 1;
            i = i + 1;
        } else {
            break;
        }
    }
    if (i < n && bytes[i] == 46) {
        i = i + 1;
        var fracDiv = 10.0;
        while (i < n) {
            var fd = bytes[i];
            if (fd >= 48 && fd <= 57) {
                val = val + ((fd - 48).toFloat() / fracDiv);
                fracDiv = fracDiv * 10.0;
                digits = digits + 1;
                i = i + 1;
            } else {
                break;
            }
        }
    }
    if (digits == 0) {
        return null;
    }
    // Support JSON scientific notation (e.g., -2.31e-5 from JSON.stringify on near-zero axes)
    if (i < n && (bytes[i] == 101 || bytes[i] == 69)) {
        var expPos = i + 1;
        var expNeg = false;
        if (expPos < n && bytes[expPos] == 45) {
            expNeg = true;
            expPos = expPos + 1;
        } else if (expPos < n && bytes[expPos] == 43) {
            expPos = expPos + 1;
        }
        var expVal = 0;
        var expDigits = 0;
        while (expPos < n) {
            var ed = bytes[expPos];
            if (ed >= 48 && ed <= 57) {
                if (expVal < 99) {
                    expVal = (expVal * 10) + (ed - 48);
                }
                expDigits = expDigits + 1;
                expPos = expPos + 1;
            } else {
                break;
            }
        }
        if (expDigits > 0) {
            i = expPos;
            if (expNeg && expVal > 18) {
                val = 0.0;
            } else {
                var cappedExp = (expVal > 18) ? 18 : expVal;
                for (var e = 0; e < cappedExp; e++) {
                    val = expNeg ? (val / 10.0) : (val * 10.0);
                }
            }
        }
    }
    return [neg ? -val : val, i] as Lang.Array;
}

function parseSignedFloatFromChars(str as Lang.String, startIdx as Lang.Number) as Lang.Array? {
    var sub = (startIdx > 0)
        ? ((startIdx < str.length()) ? str.substring(startIdx, (startIdx + 64 < str.length()) ? (startIdx + 64) : str.length()) : "")
        : ((str.length() > 64) ? str.substring(0, 64) : str);
    if (sub == null || sub.length() == 0) {
        return null;
    }
    var parsed = parseSignedFloatFromBytes(sub.toUtf8Array(), 0);
    if (parsed == null) {
        return null;
    }
    return [parsed[0], startIdx + (parsed[1] as Lang.Number)] as Lang.Array;
}

function extractJsonFloat(jsonStr as Lang.String, keyPattern as Lang.String) as Lang.Float? {
    var idx = jsonStr.find(keyPattern);
    if (idx == null) {
        return null;
    }
    var res = parseSignedFloatFromChars(jsonStr, idx + keyPattern.length());
    return (res != null) ? (res[0] as Lang.Float) : null;
}

function extractJsonZeroVecMg(jsonStr as Lang.String) as Lang.Array<Lang.Number>? {
    var idx = jsonStr.find("\"zeroGravityVec\":");
    if (idx == null) {
        return null;
    }
    var fromPos = idx + 17;
    if (fromPos >= jsonStr.length()) {
        return null;
    }
    var toPos = (fromPos + 128 < jsonStr.length()) ? (fromPos + 128) : jsonStr.length();
    var sub = jsonStr.substring(fromPos, toPos);
    if (sub == null || sub.length() == 0) {
        return null;
    }
    var bytes = sub.toUtf8Array();
    var p0 = parseSignedFloatFromBytes(bytes, 0);
    if (p0 == null) { return null; }
    var p1 = parseSignedFloatFromBytes(bytes, p0[1] as Lang.Number);
    if (p1 == null) { return null; }
    var p2 = parseSignedFloatFromBytes(bytes, p1[1] as Lang.Number);
    if (p2 == null) { return null; }
    var vx = p0[0] as Lang.Float;
    var vy = p1[0] as Lang.Float;
    var vz = p2[0] as Lang.Float;
    var norm = Math.sqrt(vx * vx + vy * vy + vz * vz).toFloat();
    var scale = 0.0;
    if (norm >= 6.0 && norm <= 13.5) {
        if (vx.abs() < 0.05 && vy.abs() < 0.05 && (vz - 9.81).abs() < 0.25) {
            return null;
        }
        scale = 101.9716;
    } else if (norm >= 0.6 && norm <= 1.45) {
        scale = 1000.0;
    } else if (norm >= 600.0 && norm <= 1450.0) {
        scale = 1.0;
    } else {
        return null;
    }
    return [
        (vx * scale).toNumber(),
        (vy * scale).toNumber(),
        (vz * scale).toNumber()
    ] as Lang.Array<Lang.Number>;
}

(:typecheck(false))
function findReleaseEffectiveCount(
    imu as Lang.Array,
    pks as Lang.Array<Lang.Float>,
    tsArr as Lang.Array<Lang.Number>,
    count as Lang.Number,
    autoEndMs as Lang.Number,
    calZeroVec as Lang.Array<Lang.Number>?,
    bowType as Lang.String
) as Lang.Number {
    if (autoEndMs != 0) {
        // In AUTO mode, startTimer == trigMs - 9500, so autoEndMs == trigMs - 15 (exact release onset regardless of callback jitter)
        var autoEff = count - 1;
        while (autoEff > 5 && tsArr[autoEff] > autoEndMs) {
            autoEff = autoEff - 1;
        }
        return (autoEff >= 4) ? autoEff : count;
    }
    var preImu = buildImuPrefixBufs(imu, count);
    var platInfo = findStillnessPlateau(imu, preImu, tsArr, count, calZeroVec);
    var bestPlatIdx = platInfo[0] as Lang.Number;
    return resolveReleaseIndexAfterPlateau(
        preImu,
        pks,
        tsArr,
        count,
        bestPlatIdx,
        platInfo[1] as Lang.Array<Lang.Float>,
        bowType
    );
}

(:typecheck(false))
function projectAimingTrajectory(
    imu as Lang.Array,
    tsArr as Lang.Array<Lang.Number>,
    effCount as Lang.Number,
    geom as Lang.Array<Lang.Float>,
    outBufs as Lang.Array,
    calZeroVec as Lang.Array<Lang.Number>?,
    allowHwGyro as Lang.Boolean,
    bowWrist as Lang.String
) as Lang.Array<Lang.Float> {
    var refs = computeAimingRefAndGyroBias(imu, tsArr, effCount, calZeroVec, allowHwGyro);
    runSixAxisFusionLoop(imu, tsArr, effCount, refs, geom, outBufs, bowWrist);
    return [refs[3], refs[4], refs[5], refs[9]] as Lang.Array<Lang.Float>;
}

(:typecheck(false))
function findSettleAndPrepIndices(
    vecs as Lang.Array,
    tsArr as Lang.Array<Lang.Number>,
    effCount as Lang.Number,
    faceRadiusCm as Lang.Float,
    isAutoShot as Lang.Boolean,
    anchorVec as Lang.Array<Lang.Float>,
    settleScale as Lang.Float,
    calZeroVec as Lang.Array<Lang.Number>?
) as Lang.Array<Lang.Number> {
    var built = buildTrajectoryPrefixBufs(vecs, tsArr, effCount, settleScale, anchorVec[3] > 0.5);
    var preSettleBufs = built[0] as Lang.Array;
    var settleIdx = findSettleIndexWithMask(vecs, preSettleBufs, tsArr, effCount, built[1] as Lang.Array<Lang.Float>);
    var prepStartIdx = findPrepStartIndexSliding(vecs, preSettleBufs, tsArr, settleIdx, faceRadiusCm, isAutoShot, anchorVec, calZeroVec);
    return [prepStartIdx, settleIdx] as Lang.Array<Lang.Number>;
}

(:typecheck(false))
function computeAimAndFollowMetrics(
    vecs as Lang.Array,
    tsArr as Lang.Array<Lang.Number>,
    bounds as Lang.Array<Lang.Number>,
    refVec as Lang.Array<Lang.Float>,
    geom as Lang.Array<Lang.Float>,
    anaRing as Lang.Array?,
    anaMeta as Lang.Array<Lang.Number>
) as Lang.Array<Lang.Float> {
    var aimCore = computeWeightedAimSwayAndMoa(vecs, tsArr, bounds, geom);
    var tailMetrics = computePostReleaseAndBreakMetrics(
        vecs,
        tsArr,
        [bounds[1], bounds[2], bounds[3]] as Lang.Array<Lang.Number>,
        refVec,
        [geom[0], aimCore[3], aimCore[4]] as Lang.Array<Lang.Float>,
        anaRing,
        anaMeta
    );
    return [aimCore[0], aimCore[1], aimCore[2], tailMetrics[0], tailMetrics[1], tailMetrics[2]] as Lang.Array<Lang.Float>;
}

(:typecheck(false))
function computePostReleaseAndBreakMetrics(
    vecs as Lang.Array,
    tsArr as Lang.Array<Lang.Number>,
    bounds as Lang.Array<Lang.Number>,
    refVec as Lang.Array<Lang.Float>,
    aimCfg as Lang.Array<Lang.Float>,
    anaRing as Lang.Array?,
    anaMeta as Lang.Array<Lang.Number>
) as Lang.Array<Lang.Float> {
    var nxArr = vecs[0] as Lang.Array<Lang.Float>;
    var nyArr = vecs[1] as Lang.Array<Lang.Float>;
    var xs = vecs[2] as Lang.Array<Lang.Float>;
    var ys = vecs[3] as Lang.Array<Lang.Float>;
    var zs = vecs[4] as Lang.Array<Lang.Float>;
    var effCount = bounds[0];
    var count = bounds[1];
    var releaseTimer = bounds[2];
    var faceRadiusCm = aimCfg[0];

    // Post-release [releaseTimer + 80ms .. releaseTimer + 340ms] Follow-Through bow-arm stability (1 m/s² = 101.9716 mg)
    var fAx = 0.0;
    var fAy = 0.0;
    var fAz = 0.0;
    var fN = 0;
    for (var fi = effCount; fi < count; fi++) {
        var dtPost = tsArr[fi] - releaseTimer;
        if (dtPost >= 80 && dtPost <= 340) {
            fAx = fAx + xs[fi];
            fAy = fAy + ys[fi];
            fAz = fAz + zs[fi];
            fN = fN + 1;
        }
    }
    if (fN < 2 && anaRing != null && anaRing[0] != null && anaRing[1] != null && anaRing[2] != null && anaRing[3] != null) {
        var ringCount = anaMeta[0];
        var ringIdx = anaMeta[1];
        var ringSize = anaMeta[2];
        for (var ri = 0; ri < ringCount; ri++) {
            var rIdx = (ringIdx - 1 - ri + ringSize) % ringSize;
            var rt = anaRing[0][rIdx];
            if (rt == null || rt < releaseTimer + 80) {
                break;
            }
            if (rt <= releaseTimer + 340) {
                fAx = fAx + anaRing[1][rIdx];
                fAy = fAy + anaRing[2][rIdx];
                fAz = fAz + anaRing[3][rIdx];
                fN = fN + 1;
            }
        }
    }
    var ftPct = 92;
    if (fN >= 2) {
        fAx = fAx / fN;
        fAy = fAy / fN;
        fAz = fAz / fN;
        var fDriftMs2 = Math.sqrt(
            (fAx - refVec[0]) * (fAx - refVec[0]) +
            (fAy - refVec[1]) * (fAy - refVec[1]) +
            (fAz - refVec[2]) * (fAz - refVec[2])
        ).toFloat() / 101.9716;
        var adjDrift = (fDriftMs2 > 0.85) ? (fDriftMs2 - 0.85) : 0.0;
        ftPct = (100.0 - adjDrift * 9.5 + 0.5).toNumber();
        if (ftPct < 42) { ftPct = 42; }
        if (ftPct > 99) { ftPct = 99; }
    }

    // Exact 500ms Release Jump (max disp) & [releaseTimer - 650 .. -280] Pre-Break anticipation check
    var halfStart = effCount - 1;
    for (var hs = 0; hs < effCount; hs++) {
        if (tsArr[hs] >= releaseTimer - 500) {
            halfStart = hs;
            break;
        }
    }
    var relJumpCm = 0.6;
    if ((effCount - halfStart) >= 2) {
        var maxDisp = 0.0;
        for (var hd = halfStart; hd < effCount; hd++) {
            var dCm = Math.sqrt(
                (nxArr[hd] - nxArr[halfStart]) * (nxArr[hd] - nxArr[halfStart]) +
                (nyArr[hd] - nyArr[halfStart]) * (nyArr[hd] - nyArr[halfStart])
            ).toFloat() * faceRadiusCm;
            if (dCm > maxDisp) { maxDisp = dCm; }
        }
        relJumpCm = maxDisp;
    }
    if (relJumpCm < 0.2) { relJumpCm = 0.2; }
    if (relJumpCm > faceRadiusCm * 0.6) { relJumpCm = faceRadiusCm * 0.6; }

    var pbSumX = 0.0;
    var pbSumY = 0.0;
    var pbN = 0;
    for (var pb = 0; pb < effCount; pb++) {
        if (tsArr[pb] >= releaseTimer - 650 && tsArr[pb] <= releaseTimer - 280) {
            pbSumX = pbSumX + nxArr[pb];
            pbSumY = pbSumY + nyArr[pb];
            pbN = pbN + 1;
        }
    }
    var pbRefNx = (pbN >= 2) ? (pbSumX / pbN) : aimCfg[1];
    var pbRefNy = (pbN >= 2) ? (pbSumY / pbN) : aimCfg[2];
    var preBreakCm = 0.3;
    for (var br = 0; br < effCount; br++) {
        if (tsArr[br] > releaseTimer - 280) {
            var bCm = Math.sqrt(
                (nxArr[br] - pbRefNx) * (nxArr[br] - pbRefNx) +
                (nyArr[br] - pbRefNy) * (nyArr[br] - pbRefNy)
            ).toFloat() * faceRadiusCm;
            if (bCm > preBreakCm) { preBreakCm = bCm; }
        }
    }
    if (preBreakCm < 0.2) { preBreakCm = 0.2; }
    if (preBreakCm > faceRadiusCm * 0.6) { preBreakCm = faceRadiusCm * 0.6; }
    return [ftPct.toFloat(), relJumpCm, preBreakCm] as Lang.Array<Lang.Float>;
}

function fastEmaAlpha(negLogOneMinusA as Lang.Float, dtRatio as Lang.Float) as Lang.Float {
    var x = negLogOneMinusA * dtRatio;
    if (x <= 0.001) {
        return 0.001;
    }
    var a = x / (1.0 + (0.5 * x) + (0.0833333 * x * x));
    if (a < 0.005) { return 0.005; }
    if (a > 0.92) { return 0.92; }
    return a.toFloat();
}

(:typecheck(false))
function extractDecimatedWindowArrays(anaBufs as Lang.Array, meta as Lang.Array<Lang.Number>) as Lang.Array? {
    var aT = anaBufs[0] as Lang.Array<Lang.Number>;
    var aAx = anaBufs[1] as Lang.Array<Lang.Float>;
    var aAy = anaBufs[2] as Lang.Array<Lang.Float>;
    var aAz = anaBufs[3] as Lang.Array<Lang.Float>;
    var aPk = anaBufs[4];
    var aGx = anaBufs[5];
    var aGy = anaBufs[6];
    var aGz = anaBufs[7];
    var anaCount = meta[0];
    var anaIdx = meta[1];
    var anaSize = meta[2];
    var winStart = meta[3];
    var endT = meta[4];

    var rawCount = 0;
    for (var i = 0; i < anaCount; i++) {
        var idx = (anaIdx - 1 - i + anaSize) % anaSize;
        var st = aT[idx];
        if (st != null && st >= winStart && st <= endT) {
            rawCount = rawCount + 1;
        }
    }
    if (rawCount < 4) {
        return null;
    }

    var matchIdx = new [rawCount] as Lang.Array<Lang.Number>;
    var mWrite = rawCount - 1;
    for (var j = 0; j < anaCount && mWrite >= 0; j++) {
        var rIdx = (anaIdx - 1 - j + anaSize) % anaSize;
        var rt = aT[rIdx];
        if (rt != null && rt >= winStart && rt <= endT) {
            matchIdx[mWrite] = rIdx;
            mWrite = mWrite - 1;
        }
    }

    var maxWork = (anaSize <= 185) ? 120 : ((anaSize <= 250) ? 150 : 185);
    var count = (rawCount > maxWork) ? maxWork : rawCount;
    var xs = new [count] as Lang.Array<Lang.Float>;
    var ys = new [count] as Lang.Array<Lang.Float>;
    var zs = new [count] as Lang.Array<Lang.Float>;
    var pks = new [count] as Lang.Array<Lang.Float>;
    var gxs = new [count] as Lang.Array<Lang.Float>;
    var gys = new [count] as Lang.Array<Lang.Float>;
    var gzs = new [count] as Lang.Array<Lang.Float>;
    var tsArr = new [count] as Lang.Array<Lang.Number>;
    for (var c = 0; c < count; c++) {
        var gStart = (c * rawCount) / count;
        var gEnd = ((c + 1) * rawCount) / count;
        if (gEnd <= gStart) { gEnd = gStart + 1; }
        if (gEnd > rawCount) { gEnd = rawCount; }
        var gCnt = gEnd - gStart;
        var repIdx = matchIdx[gEnd - 1];
        tsArr[c] = aT[repIdx];
        if (gCnt == 1) {
            xs[c] = aAx[repIdx];
            ys[c] = aAy[repIdx];
            zs[c] = aAz[repIdx];
            pks[c] = (aPk != null && aPk[repIdx] != null) ? aPk[repIdx] : 0.0;
            gxs[c] = (aGx != null && aGx[repIdx] != null) ? aGx[repIdx] : 0.0;
            gys[c] = (aGy != null && aGy[repIdx] != null) ? aGy[repIdx] : 0.0;
            gzs[c] = (aGz != null && aGz[repIdx] != null) ? aGz[repIdx] : 0.0;
        } else {
            decimateWindowBin(anaBufs, matchIdx, gStart, gEnd, c, [xs, ys, zs, pks, gxs, gys, gzs]);
        }
    }
    return [xs, ys, zs, gxs, gys, gzs, pks, tsArr, count];
}

(:typecheck(false))
function decimateWindowBin(
    anaBufs as Lang.Array,
    matchIdx as Lang.Array<Lang.Number>,
    gStart as Lang.Number,
    gEnd as Lang.Number,
    outIdx as Lang.Number,
    dst as Lang.Array
) as Void {
    var aAx = anaBufs[1] as Lang.Array<Lang.Float>;
    var aAy = anaBufs[2] as Lang.Array<Lang.Float>;
    var aAz = anaBufs[3] as Lang.Array<Lang.Float>;
    var aPk = anaBufs[4];
    var aGx = anaBufs[5];
    var aGy = anaBufs[6];
    var aGz = anaBufs[7];
    var gCnt = gEnd - gStart;
    var repIdx = matchIdx[gEnd - 1];
    var sumX = 0.0;
    var sumY = 0.0;
    var sumZ = 0.0;
    var sumGx = 0.0;
    var sumGy = 0.0;
    var sumGz = 0.0;
    var maxPk = 0.0;
    var maxDev = -1.0;
    var pkIdx = repIdx;
    var prevGMag = -1.0;
    for (var g = gStart; g < gEnd; g++) {
        var bIdx = matchIdx[g];
        var bx = aAx[bIdx];
        var by = aAy[bIdx];
        var bz = aAz[bIdx];
        sumX = sumX + bx;
        sumY = sumY + by;
        sumZ = sumZ + bz;
        var bMag = Math.sqrt(bx * bx + by * by + bz * bz).toFloat();
        var bDev = (bMag - 1000.0).abs();
        if (bDev > maxDev) {
            maxDev = bDev;
            pkIdx = bIdx;
        }
        if (prevGMag >= 0.0) {
            var intraJump = (bMag - prevGMag).abs();
            if (intraJump > maxPk) { maxPk = intraJump; }
        }
        prevGMag = bMag;
        if (aPk != null && aPk[bIdx] != null && aPk[bIdx] > maxPk) {
            maxPk = aPk[bIdx];
        }
        if (aGx != null && aGx[bIdx] != null) { sumGx = sumGx + aGx[bIdx]; }
        if (aGy != null && aGy[bIdx] != null) { sumGy = sumGy + aGy[bIdx]; }
        if (aGz != null && aGz[bIdx] != null) { sumGz = sumGz + aGz[bIdx]; }
    }
    if (maxDev > 120.0) {
        dst[0][outIdx] = aAx[pkIdx];
        dst[1][outIdx] = aAy[pkIdx];
        dst[2][outIdx] = aAz[pkIdx];
    } else {
        dst[0][outIdx] = (sumX / gCnt).toFloat();
        dst[1][outIdx] = (sumY / gCnt).toFloat();
        dst[2][outIdx] = (sumZ / gCnt).toFloat();
    }
    dst[3][outIdx] = maxPk;
    dst[4][outIdx] = (sumGx / gCnt).toFloat();
    dst[5][outIdx] = (sumGy / gCnt).toFloat();
    dst[6][outIdx] = (sumGz / gCnt).toFloat();
}

(:typecheck(false))
function buildImuPrefixBufs(imu as Lang.Array, count as Lang.Number) as Lang.Array {
    var xs = imu[0] as Lang.Array<Lang.Float>;
    var ys = imu[1] as Lang.Array<Lang.Float>;
    var zs = imu[2] as Lang.Array<Lang.Float>;
    var gxs = imu[3] as Lang.Array<Lang.Float>;
    var gys = imu[4] as Lang.Array<Lang.Float>;
    var gzs = imu[5] as Lang.Array<Lang.Float>;
    var magArr = new [count] as Lang.Array<Lang.Float>;
    var linArr = new [count] as Lang.Array<Lang.Float>;
    var gyArr = new [count] as Lang.Array<Lang.Float>;
    var pLin = new [count + 1] as Lang.Array<Lang.Float>;
    var pGy = new [count + 1] as Lang.Array<Lang.Float>;
    var pAx = new [count + 1] as Lang.Array<Lang.Float>;
    var pAy = new [count + 1] as Lang.Array<Lang.Float>;
    var pAz = new [count + 1] as Lang.Array<Lang.Float>;
    pLin[0] = 0.0;
    pGy[0] = 0.0;
    pAx[0] = 0.0;
    pAy[0] = 0.0;
    pAz[0] = 0.0;
    for (var i = 0; i < count; i++) {
        var xi = xs[i];
        var yi = ys[i];
        var zi = zs[i];
        var magI = Math.sqrt(xi * xi + yi * yi + zi * zi).toFloat();
        var linI = (magI - 1000.0).abs();
        var gyI = Math.sqrt(gxs[i] * gxs[i] + gys[i] * gys[i] + gzs[i] * gzs[i]).toFloat();
        magArr[i] = magI;
        linArr[i] = linI;
        gyArr[i] = gyI;
        pLin[i + 1] = pLin[i] + linI;
        pGy[i + 1] = pGy[i] + gyI;
        pAx[i + 1] = pAx[i] + xi;
        pAy[i + 1] = pAy[i] + yi;
        pAz[i + 1] = pAz[i] + zi;
    }
    return [magArr, linArr, gyArr, pLin, pGy, pAx, pAy, pAz];
}

(:typecheck(false))
function findStillnessPlateau(
    imu as Lang.Array,
    preImu as Lang.Array,
    tsArr as Lang.Array<Lang.Number>,
    count as Lang.Number,
    calZeroVec as Lang.Array<Lang.Number>?
) as Lang.Array {
    var xs = imu[0] as Lang.Array<Lang.Float>;
    var ys = imu[1] as Lang.Array<Lang.Float>;
    var zs = imu[2] as Lang.Array<Lang.Float>;
    var pLin = preImu[3] as Lang.Array<Lang.Float>;
    var pGy = preImu[4] as Lang.Array<Lang.Float>;
    var pAx = preImu[5] as Lang.Array<Lang.Float>;
    var pAy = preImu[6] as Lang.Array<Lang.Float>;
    var pAz = preImu[7] as Lang.Array<Lang.Float>;

    var calMode = 0; // 0: none, 1: rest, 2: aim
    var czX = 0.0;
    var czY = 0.0;
    var czZ = 0.0;
    if (calZeroVec != null && calZeroVec.size() == 3) {
        czX = calZeroVec[0].toFloat();
        czY = calZeroVec[1].toFloat();
        czZ = calZeroVec[2].toFloat();
        var czNorm = Math.sqrt(czX * czX + czY * czY + czZ * czZ).toFloat();
        if (czNorm >= 600.0 && czNorm <= 1350.0) {
            var isAimCal = ((czX.abs() / czNorm) <= 0.55) && (Math.sqrt(czY * czY + czZ * czZ).toFloat() >= 690.0);
            calMode = isAimCal ? 2 : 1;
        }
    }

    var bestPlatIdx = -1;
    var bestPlatScore = -1.0;
    var curRunStart = -1;
    var platVec = [xs[count - 1], ys[count - 1], zs[count - 1]] as Lang.Array<Lang.Float>;
    var winDurTotal = (tsArr[count - 1] - tsArr[0] > 1000) ? (tsArr[count - 1] - tsArr[0]).toFloat() : 1000.0;
    var wFrom = 0;

    for (var pScan = 3; pScan < count; pScan++) {
        while (wFrom < pScan && (tsArr[pScan] - tsArr[wFrom]) > 350) {
            wFrom = wFrom + 1;
        }
        var wCnt = (pScan - wFrom) + 1;
        var mAx = (pAx[pScan + 1] - pAx[wFrom]) / wCnt;
        var mAy = (pAy[pScan + 1] - pAy[wFrom]) / wCnt;
        var mAz = (pAz[pScan + 1] - pAz[wFrom]) / wCnt;
        var minY = ys[wFrom];
        var maxY = minY;
        var minZ = zs[wFrom];
        var maxZ = minZ;
        for (var w = wFrom + 1; w <= pScan; w++) {
            if (ys[w] < minY) { minY = ys[w]; }
            if (ys[w] > maxY) { maxY = ys[w]; }
            if (zs[w] < minZ) { minZ = zs[w]; }
            if (zs[w] > maxZ) { maxZ = zs[w]; }
        }
        var gNormW = Math.sqrt(mAx * mAx + mAy * mAy + mAz * mAz).toFloat();
        if (gNormW < 400.0) { gNormW = 1000.0; }
        var postureOk = ((mAx.abs() / gNormW) <= 0.80) && (Math.sqrt(mAy * mAy + mAz * mAz).toFloat() >= 570.0);
        var spanOk = ((maxY - minY) <= 245.0) && ((maxZ - minZ) <= 245.0);
        var calDist = (calMode > 0)
            ? Math.sqrt((mAx - czX) * (mAx - czX) + (mAy - czY) * (mAy - czY) + (mAz - czZ) * (mAz - czZ)).toFloat()
            : 0.0;
        var calOk = (calMode == 1) ? (calDist >= 183.0) : true;
        if (postureOk && calOk && spanOk && ((pLin[pScan + 1] - pLin[wFrom]) / wCnt) <= 128.0 && ((pGy[pScan + 1] - pGy[wFrom]) / wCnt) <= 0.48) {
            if (curRunStart < 0) { curRunStart = pScan; }
            var runDur = tsArr[pScan] - tsArr[curRunStart];
            if (runDur >= 440 && (tsArr[pScan] - tsArr[0]) >= 640) {
                var calBonus = (calMode == 2 && calDist <= 367.0) ? 150.0 : 0.0;
                var pScore = runDur.toFloat() + (((tsArr[pScan] - tsArr[0]).toFloat() / winDurTotal) * 350.0) + calBonus;
                if (pScore >= bestPlatScore) {
                    bestPlatScore = pScore;
                    bestPlatIdx = pScan;
                    platVec[0] = mAx;
                    platVec[1] = mAy;
                    platVec[2] = mAz;
                }
            }
        } else {
            curRunStart = -1;
        }
    }
    return [bestPlatIdx, platVec];
}

(:typecheck(false))
function resolveReleaseIndexAfterPlateau(
    preBufs as Lang.Array,
    pks as Lang.Array<Lang.Float>,
    tsArr as Lang.Array<Lang.Number>,
    count as Lang.Number,
    bestPlatIdx as Lang.Number,
    platVec as Lang.Array<Lang.Float>,
    bowType as Lang.String
) as Lang.Number {
    var magArr = preBufs[0] as Lang.Array<Lang.Float>;
    var linArr = preBufs[1] as Lang.Array<Lang.Float>;
    var gyArr = preBufs[2] as Lang.Array<Lang.Float>;
    var pLin = preBufs[3] as Lang.Array<Lang.Float>;
    var pGy = preBufs[4] as Lang.Array<Lang.Float>;
    var minJerkMg = bowType.equals("Compound") ? 428.0 : (bowType.equals("Recurve") ? 316.0 : 367.0);
    var minImpMg = bowType.equals("Compound") ? 367.0 : (bowType.equals("Recurve") ? 275.0 : 316.0);
    var searchStartMs = (bestPlatIdx >= 0)
        ? ((tsArr[bestPlatIdx] - 320 > tsArr[0] + 700) ? (tsArr[bestPlatIdx] - 320) : (tsArr[0] + 700))
        : (tsArr[0] + 800);

    var lo520 = 0;
    var hi45 = 0;
    for (var rScan = 3; rScan < count; rScan++) {
        var sT = tsArr[rScan];
        while (lo520 < rScan && tsArr[lo520] < (sT - 520)) {
            lo520 = lo520 + 1;
        }
        while (hi45 < rScan && tsArr[hi45] <= (sT - 45)) {
            hi45 = hi45 + 1;
        }
        if (sT < searchStartMs || (tsArr[count - 1] - sT) > 9000) {
            continue;
        }
        var magCur = magArr[rScan];
        var maxJerk = pks[rScan];
        for (var jk = 1; rScan - jk >= 0 && (jk <= 2 || (sT - tsArr[rScan - jk]) <= 90); jk++) {
            var jump = (magCur - magArr[rScan - jk]).abs();
            if (jump > maxJerk) { maxJerk = jump; }
        }
        if (maxJerk < minJerkMg || (linArr[rScan] + gyArr[rScan] * 112.0) < minImpMg) {
            continue;
        }

        var preN = hi45 - lo520;
        if (preN < 3) {
            continue;
        }
        if (((pLin[hi45] - pLin[lo520]) / preN) > 138.0 || ((pGy[hi45] - pGy[lo520]) / preN) > 0.55) {
            continue;
        }
        if (bestPlatIdx >= 0) {
            var dAx = (((preBufs[5][hi45] - preBufs[5][lo520]) / preN) - platVec[0]).toFloat();
            var dAy = (((preBufs[6][hi45] - preBufs[6][lo520]) / preN) - platVec[1]).toFloat();
            var dAz = (((preBufs[7][hi45] - preBufs[7][lo520]) / preN) - platVec[2]).toFloat();
            if (Math.sqrt(dAx * dAx + dAy * dAy + dAz * dAz).toFloat() > 316.0) {
                continue;
            }
        }

        var onsetIdx = rScan;
        while (onsetIdx > 4 && (sT - tsArr[onsetIdx - 1]) <= 90) {
            if (linArr[onsetIdx - 1] <= 122.0 && gyArr[onsetIdx - 1] <= 0.45) {
                break;
            }
            onsetIdx = onsetIdx - 1;
        }
        var preCount = (onsetIdx >= 5) ? onsetIdx : 4;
        return (preCount <= count) ? preCount : count;
    }

    if (bestPlatIdx >= 4) {
        return (bestPlatIdx + 1 <= count) ? (bestPlatIdx + 1) : count;
    }
    var fallbackEff = (count >= 6) ? (count - 2) : count;
    return (fallbackEff >= 4) ? fallbackEff : count;
}

(:typecheck(false))
function computeAimingRefAndGyroBias(
    imu as Lang.Array,
    tsArr as Lang.Array<Lang.Number>,
    effCount as Lang.Number,
    calZeroVec as Lang.Array<Lang.Number>?,
    allowHwGyro as Lang.Boolean
) as Lang.Array<Lang.Float> {
    var xs = imu[0] as Lang.Array<Lang.Float>;
    var ys = imu[1] as Lang.Array<Lang.Float>;
    var zs = imu[2] as Lang.Array<Lang.Float>;
    var gxs = imu[3] as Lang.Array<Lang.Float>;
    var gys = imu[4] as Lang.Array<Lang.Float>;
    var gzs = imu[5] as Lang.Array<Lang.Float>;

    var endMs = tsArr[effCount - 1];
    var refAx = 0.0;
    var refAy = 0.0;
    var refAz = 0.0;
    var refGx = 0.0;
    var refGy = 0.0;
    var refGz = 0.0;
    var refN = 0;
    var biasN = 0;
    var hasRealGyro = false;
    for (var r = 0; r < effCount; r++) {
        if (gxs[r].abs() > 0.001 || gys[r].abs() > 0.001 || gzs[r].abs() > 0.001) {
            hasRealGyro = true;
        }
        var ageMs = endMs - tsArr[r];
        if (ageMs >= 85 && ageMs <= 900) {
            refAx = refAx + xs[r];
            refAy = refAy + ys[r];
            refAz = refAz + zs[r];
            refN = refN + 1;
            var rMag = Math.sqrt(xs[r] * xs[r] + ys[r] * ys[r] + zs[r] * zs[r]).toFloat();
            var rGyMag = Math.sqrt(gxs[r] * gxs[r] + gys[r] * gys[r] + gzs[r] * gzs[r]).toFloat();
            if ((rMag - 1000.0).abs() <= 46.0 && rGyMag <= 0.12) {
                refGx = refGx + gxs[r];
                refGy = refGy + gys[r];
                refGz = refGz + gzs[r];
                biasN = biasN + 1;
            }
        }
    }
    if (refN < 3) {
        var refStart = (effCount > 8) ? (effCount - 8) : 0;
        refAx = 0.0; refAy = 0.0; refAz = 0.0; refN = 0;
        for (var r2 = refStart; r2 < effCount; r2++) {
            refAx = refAx + xs[r2];
            refAy = refAy + ys[r2];
            refAz = refAz + zs[r2];
            refN = refN + 1;
        }
    }
    if (refN < 1) { refN = 1; }
    refAx = refAx / refN;
    refAy = refAy / refN;
    refAz = refAz / refN;
    var anchorAx = refAx;
    var anchorAy = refAy;
    var anchorAz = refAz;

    if (calZeroVec != null && calZeroVec.size() == 3) {
        var czX = calZeroVec[0].toFloat();
        var czY = calZeroVec[1].toFloat();
        var czZ = calZeroVec[2].toFloat();
        var czNorm = Math.sqrt(czX * czX + czY * czY + czZ * czZ).toFloat();
        if (czNorm >= 600.0 && czNorm <= 1350.0) {
            var dCal = Math.sqrt((anchorAx - czX) * (anchorAx - czX) + (anchorAy - czY) * (anchorAy - czY) + (anchorAz - czZ) * (anchorAz - czZ)).toFloat();
            if (dCal <= 224.0) {
                refAx = 0.85 * refAx + 0.15 * czX;
                refAy = 0.85 * refAy + 0.15 * czY;
                refAz = 0.85 * refAz + 0.15 * czZ;
            }
        }
    }
    var biasGx = (biasN >= 3) ? (refGx / biasN) : 0.0;
    var biasGy = (biasN >= 3) ? (refGy / biasN) : 0.0;
    var biasGz = (biasN >= 3) ? (refGz / biasN) : 0.0;
    if (biasGx > 0.045) { biasGx = 0.045; }
    if (biasGx < -0.045) { biasGx = -0.045; }
    if (biasGy > 0.045) { biasGy = 0.045; }
    if (biasGy < -0.045) { biasGy = -0.045; }
    if (biasGz > 0.045) { biasGz = 0.045; }
    if (biasGz < -0.045) { biasGz = -0.045; }

    var useGyro = (hasRealGyro && allowHwGyro);
    return [refAx, refAy, refAz, anchorAx, anchorAy, anchorAz, biasGx, biasGy, biasGz, useGyro ? 1.0 : 0.0] as Lang.Array<Lang.Float>;
}

(:typecheck(false))
function runSixAxisFusionLoop(
    imu as Lang.Array,
    tsArr as Lang.Array<Lang.Number>,
    n as Lang.Number,
    refs as Lang.Array<Lang.Float>,
    geom as Lang.Array<Lang.Float>,
    outBufs as Lang.Array,
    bowWrist as Lang.String
) as Void {
    var xs = imu[0] as Lang.Array<Lang.Float>;
    var ys = imu[1] as Lang.Array<Lang.Float>;
    var zs = imu[2] as Lang.Array<Lang.Float>;
    var nxArr = outBufs[0] as Lang.Array<Lang.Float>;
    var nyArr = outBufs[1] as Lang.Array<Lang.Float>;

    var refNorm = Math.sqrt(refs[0] * refs[0] + refs[1] * refs[1] + refs[2] * refs[2]).toFloat();
    if (refNorm < 400.0) { refNorm = 1000.0; }
    var wristSign = bowWrist.equals("RIGHT") ? -1.0 : 1.0;
    var ux = refs[0] / refNorm;
    var uy = refs[1] / refNorm;
    var uz = refs[2] / refNorm;
    var ly = -wristSign * uz;
    var lz = wristSign * uy;
    var lNorm = Math.sqrt(ly * ly + lz * lz).toFloat();
    if (lNorm < 0.25) { lNorm = 0.25; }
    ly = ly / lNorm;
    lz = lz / lNorm;
    var refSin = wristSign * ux;
    if (refSin > 0.98) { refSin = 0.98; }
    if (refSin < -0.98) { refSin = -0.98; }
    var refElevRad = Math.asin(refSin).toFloat();

    var sAx = xs[0];
    var sAy = ys[0];
    var sAz = zs[0];
    var initNorm = Math.sqrt(sAx * sAx + sAy * sAy + sAz * sAz).toFloat();
    if (initNorm < 400.0) { initNorm = 1000.0; }
    var initSin = (wristSign * sAx) / initNorm;
    if (initSin > 0.98) { initSin = 0.98; }
    if (initSin < -0.98) { initSin = -0.98; }
    var gYaw = 0.0;
    var gPitch = -(Math.asin(initSin).toFloat() - refElevRad) * 0.28;
    var useGyro = (refs[9] > 0.5);
    var defaultDt = (n > 1) ? ((tsArr[1] - tsArr[0]).toFloat() / 1000.0) : 0.04;
    if (defaultDt < 0.002) { defaultDt = 0.002; }
    if (defaultDt > 0.12) { defaultDt = 0.12; }

    for (var m = 0; m < n; m++) {
        var dtSec = (m > 0) ? ((tsArr[m] - tsArr[m - 1]).toFloat() / 1000.0) : defaultDt;
        if (dtSec < 0.002) { dtSec = 0.002; }
        if (dtSec > 0.12) { dtSec = 0.12; }
        var dtRatio = dtSec / 0.02;
        var rawX = xs[m];
        var rawY = ys[m];
        var rawZ = zs[m];
        var isShockM = ((Math.sqrt(rawX * rawX + rawY * rawY + rawZ * rawZ).toFloat() - 1000.0).abs() > 56.0);
        var alphaG = fastEmaAlpha(isShockM ? 0.051293 : 0.274437, dtRatio);
        sAx = (1.0 - alphaG) * sAx + alphaG * rawX;
        sAy = (1.0 - alphaG) * sAy + alphaG * rawY;
        sAz = (1.0 - alphaG) * sAz + alphaG * rawZ;
        xs[m] = sAx;
        ys[m] = sAy;
        zs[m] = sAz;
        var sNorm = Math.sqrt(sAx * sAx + sAy * sAy + sAz * sAz).toFloat();
        if (sNorm < 400.0) { sNorm = 1000.0; }
        var curSin = (wristSign * sAx) / sNorm;
        if (curSin > 0.98) { curSin = 0.98; }
        if (curSin < -0.98) { curSin = -0.98; }
        var accPitch = -(Math.asin(curSin).toFloat() - refElevRad) * 0.28;

        var cGx = (imu[3][m] - refs[6]).toFloat();
        var cGy = (imu[4][m] - refs[7]).toFloat();
        var cGz = (imu[5][m] - refs[8]).toFloat();
        imu[3][m] = cGx;
        imu[4][m] = cGy;
        imu[5][m] = cGz;
        if (useGyro) {
            var gShock = isShockM ? 0.08 : 1.0;
            if (m > 0) {
                var alphaPitchAcc = fastEmaAlpha(0.174353, dtRatio);
                gYaw = gYaw + (-(cGx * ux + cGy * uy + cGz * uz)) * gShock * dtSec * 0.28;
                gPitch = (1.0 - alphaPitchAcc) * (gPitch + (-(cGy * ly + cGz * lz)) * gShock * dtSec * 0.28) + alphaPitchAcc * accPitch;
            } else {
                gPitch = accPitch;
            }
        } else {
            gYaw = (((sAy - refs[1]) * ly + (sAz - refs[2]) * lz) / refNorm) * 0.35;
            gPitch = accPitch;
        }
        nxArr[m] = gYaw;
        nyArr[m] = gPitch;
        var linDeltaMs2 = Math.sqrt((rawX - sAx) * (rawX - sAx) + (rawY - sAy) * (rawY - sAy) + (rawZ - sAz) * (rawZ - sAz)).toFloat() / 101.9716;
        outBufs[3][m] = linDeltaMs2 + Math.sqrt(cGx * cGx + cGy * cGy + cGz * cGz).toFloat() * 1.6;
        outBufs[2][m] = Math.sqrt((sAx - refs[3]) * (sAx - refs[3]) + (sAy - refs[4]) * (sAy - refs[4]) + (sAz - refs[5]) * (sAz - refs[5])).toFloat();
    }

    var endMs = tsArr[n - 1];
    var meanYaw = 0.0;
    var meanPitch = 0.0;
    var cN = 0;
    for (var c = 0; c < n; c++) {
        if ((endMs - tsArr[c]) <= 1200) {
            meanYaw = meanYaw + nxArr[c];
            meanPitch = meanPitch + nyArr[c];
            cN = cN + 1;
        }
    }
    if (cN < 3) {
        meanYaw = 0.0; meanPitch = 0.0; cN = 0;
        var cFrom = (n > 5) ? (n - 5) : 0;
        for (var c2 = cFrom; c2 < n; c2++) {
            meanYaw = meanYaw + nxArr[c2];
            meanPitch = meanPitch + nyArr[c2];
            cN = cN + 1;
        }
    }
    if (cN > 0) {
        meanYaw = meanYaw / cN;
        meanPitch = meanPitch / cN;
    }
    for (var p = 0; p < n; p++) {
        var px = ((Math.tan(nxArr[p] - meanYaw).toFloat() * geom[1]) / geom[0]).toFloat();
        var py = ((Math.tan(nyArr[p] - meanPitch).toFloat() * geom[1]) / geom[0]).toFloat();
        if (px > 1.08) { px = 1.08; }
        if (px < -1.08) { px = -1.08; }
        if (py > 1.08) { py = 1.08; }
        if (py < -1.08) { py = -1.08; }
        nxArr[p] = px;
        nyArr[p] = py;
    }
}

(:typecheck(false))
function buildTrajectoryPrefixBufs(
    vecs as Lang.Array,
    tsArr as Lang.Array<Lang.Number>,
    effCount as Lang.Number,
    rawSettleScale as Lang.Float,
    hasGyroData as Lang.Boolean
) as Lang.Array {
    var nxArr = vecs[0] as Lang.Array<Lang.Float>;
    var nyArr = vecs[1] as Lang.Array<Lang.Float>;
    var gdArr = vecs[2] as Lang.Array<Lang.Float>;
    var enArr = vecs[9] as Lang.Array<Lang.Float>;

    var radArr = new [effCount] as Lang.Array<Lang.Float>;
    var gyMagArr = new [effCount] as Lang.Array<Lang.Float>;
    var cumPath = new [effCount] as Lang.Array<Lang.Float>;
    var pRad = new [effCount + 1] as Lang.Array<Lang.Float>;
    var pGd = new [effCount + 1] as Lang.Array<Lang.Float>;
    var pEn = new [effCount + 1] as Lang.Array<Lang.Float>;
    var pGyMag = new [effCount + 1] as Lang.Array<Lang.Float>;
    var pGxDt = new [effCount + 1] as Lang.Array<Lang.Float>;
    var pGyDt = new [effCount + 1] as Lang.Array<Lang.Float>;
    var pGzDt = new [effCount + 1] as Lang.Array<Lang.Float>;
    pRad[0] = 0.0;
    pGd[0] = 0.0;
    pEn[0] = 0.0;
    pGyMag[0] = 0.0;
    pGxDt[0] = 0.0;
    pGyDt[0] = 0.0;
    pGzDt[0] = 0.0;

    var endMs = tsArr[effCount - 1];
    var baseAcc = [0.0, 0.0, 0.0, 0.0] as Lang.Array<Lang.Float>;
    var baseN = 0;
    for (var b = 0; b < effCount; b++) {
        var nxb = nxArr[b];
        var nyb = nyArr[b];
        var rVal = Math.sqrt(nxb * nxb + nyb * nyb).toFloat();
        var gxb = vecs[3][b] as Lang.Float;
        var gyb = vecs[4][b] as Lang.Float;
        var gzb = vecs[5][b] as Lang.Float;
        var gyVal = Math.sqrt(gxb * gxb + gyb * gyb + gzb * gzb).toFloat();
        radArr[b] = rVal;
        gyMagArr[b] = gyVal;
        if (b == 0) {
            cumPath[0] = 0.0;
        } else {
            var sDx = nxb - nxArr[b - 1];
            var sDy = nyb - nyArr[b - 1];
            cumPath[b] = cumPath[b - 1] + Math.sqrt(sDx * sDx + sDy * sDy).toFloat();
        }
        var dtB = (b > 0) ? ((tsArr[b] - tsArr[b - 1]).toFloat() / 1000.0) : 0.04;
        if (dtB < 0.002) { dtB = 0.002; }
        if (dtB > 0.12) { dtB = 0.12; }
        pRad[b + 1] = pRad[b] + rVal;
        pGd[b + 1] = pGd[b] + gdArr[b];
        pEn[b + 1] = pEn[b] + enArr[b];
        pGyMag[b + 1] = pGyMag[b] + gyVal;
        pGxDt[b + 1] = pGxDt[b] + (gxb * dtB);
        pGyDt[b + 1] = pGyDt[b] + (gyb * dtB);
        pGzDt[b + 1] = pGzDt[b] + (gzb * dtB);

        var bAge = endMs - tsArr[b];
        if (bAge >= 100 && bAge <= 850) {
            baseAcc[0] = baseAcc[0] + gdArr[b];
            baseAcc[1] = baseAcc[1] + gyVal;
            baseAcc[2] = baseAcc[2] + enArr[b];
            baseAcc[3] = baseAcc[3] + rVal;
            baseN = baseN + 1;
        }
    }
    if (baseN < 3) {
        baseAcc = [0.0, 0.0, 0.0, 0.0] as Lang.Array<Lang.Float>;
        baseN = 0;
        for (var b2 = (effCount > 6) ? (effCount - 6) : 0; b2 < effCount; b2++) {
            baseAcc[0] = baseAcc[0] + gdArr[b2];
            baseAcc[1] = baseAcc[1] + gyMagArr[b2];
            baseAcc[2] = baseAcc[2] + enArr[b2];
            baseAcc[3] = baseAcc[3] + radArr[b2];
            baseN = baseN + 1;
        }
    }
    var lims = computeSettleThresholdsFromBase(baseAcc, baseN, rawSettleScale, hasGyroData);
    return [[radArr, gyMagArr, cumPath, pRad, pGd, pEn, pGyMag, pGxDt, pGyDt, pGzDt], lims];
}

function computeSettleThresholdsFromBase(
    baseAcc as Lang.Array<Lang.Float>,
    baseN as Lang.Number,
    rawSettleScale as Lang.Float,
    hasGyroData as Lang.Boolean
) as Lang.Array<Lang.Float> {
    var sc = rawSettleScale;
    if (sc < 0.55) { sc = 0.55; }
    if (sc > 1.45) { sc = 1.45; }
    var anchorMeanGd = (baseN > 0) ? (baseAcc[0] / baseN) : 20.0;
    var anchorMeanGy = (baseN > 0) ? (baseAcc[1] / baseN) : 0.03;
    var anchorMeanEn = (baseN > 0) ? (baseAcc[2] / baseN) : 0.12;
    var anchorMeanRad = (baseN > 0) ? (baseAcc[3] / baseN) : 0.09;

    var gdLimitMg = ((anchorMeanGd * 2.25 + 21.4 > 40.8) ? (anchorMeanGd * 2.25 + 21.4) : 40.8) * sc;
    if (gdLimitMg < 36.7) { gdLimitMg = 36.7; }
    if (gdLimitMg > 114.2) { gdLimitMg = 114.2; }
    var gyLimit = ((anchorMeanGy * 2.28 + 0.044 > 0.084) ? (anchorMeanGy * 2.28 + 0.044) : 0.084) * sc;
    if (gyLimit < 0.078) { gyLimit = 0.078; }
    if (gyLimit > 0.20) { gyLimit = 0.20; }
    var enLimit = ((anchorMeanEn * 2.28 + 0.31 > 0.70) ? (anchorMeanEn * 2.28 + 0.31) : 0.70) * sc;
    if (enLimit < 0.62) { enLimit = 0.62; }
    if (enLimit > 1.44) { enLimit = 1.44; }
    var netDispLimit = ((anchorMeanGy * 0.62 + 0.0098 > 0.0175) ? (anchorMeanGy * 0.62 + 0.0098) : 0.0175) * sc;
    if (netDispLimit < 0.015) { netDispLimit = 0.015; }
    if (netDispLimit > 0.032) { netDispLimit = 0.032; }
    var settleRad = ((anchorMeanRad * 2.05 + 0.06 > 0.21) ? (anchorMeanRad * 2.05 + 0.06) : 0.21) * sc;
    if (settleRad < 0.16) { settleRad = 0.16; }
    if (settleRad > 0.36) { settleRad = 0.36; }
    var gravDriftLimitMg = ((anchorMeanGd * 1.78 + 19.4 > 31.6) ? (anchorMeanGd * 1.78 + 19.4) : 31.6) * sc;
    if (gravDriftLimitMg < 27.5) { gravDriftLimitMg = 27.5; }
    if (gravDriftLimitMg > 75.5) { gravDriftLimitMg = 75.5; }
    return [settleRad, gdLimitMg, gyLimit, enLimit, netDispLimit, gravDriftLimitMg, sc, hasGyroData ? 1.0 : 0.0] as Lang.Array<Lang.Float>;
}

(:typecheck(false))
function findSettleIndexWithMask(
    vecs as Lang.Array,
    preBufs as Lang.Array,
    tsArr as Lang.Array<Lang.Number>,
    effCount as Lang.Number,
    lims as Lang.Array<Lang.Float>
) as Lang.Number {
    var nxArr = vecs[0] as Lang.Array<Lang.Float>;
    var nyArr = vecs[1] as Lang.Array<Lang.Float>;
    var gdArr = vecs[2] as Lang.Array<Lang.Float>;
    var radArr = preBufs[0] as Lang.Array<Lang.Float>;
    var gyMagArr = preBufs[1] as Lang.Array<Lang.Float>;
    var settleRad = lims[0];
    var gdLimitMg = lims[1];
    var gyLimit = lims[2];
    var monoLimitNorm = (settleRad * 0.90 > 0.21 * lims[6]) ? (settleRad * 0.90) : (0.21 * lims[6]);
    var hasGyroData = (lims[7] > 0.5);

    var outMask = new [effCount] as Lang.Array<Lang.Boolean>;
    var prevIdx = 0;
    for (var mi = 0; mi < effCount; mi++) {
        var winStart = tsArr[mi] - 350;
        while (prevIdx < mi && tsArr[prevIdx] < winStart) {
            prevIdx = prevIdx + 1;
        }
        var wN = (mi - prevIdx) + 1;
        var meanR = ((preBufs[3][mi + 1] - preBufs[3][prevIdx]) / wN).toFloat();
        var meanG = ((preBufs[4][mi + 1] - preBufs[4][prevIdx]) / wN).toFloat();
        var meanEn = ((preBufs[5][mi + 1] - preBufs[5][prevIdx]) / wN).toFloat();
        var gyroOut = false;
        if (hasGyroData) {
            var meanGy = ((preBufs[6][mi + 1] - preBufs[6][prevIdx]) / wN).toFloat();
            var sGx = (preBufs[7][mi + 1] - preBufs[7][prevIdx]).toFloat();
            var sGy = (preBufs[8][mi + 1] - preBufs[8][prevIdx]).toFloat();
            var sGz = (preBufs[9][mi + 1] - preBufs[9][prevIdx]).toFloat();
            var netDisp = Math.sqrt(sGx * sGx + sGy * sGy + sGz * sGz).toFloat();
            gyroOut = (meanGy > gyLimit || netDisp > lims[4]);
        }
        var dSx = (vecs[6][mi] - vecs[6][prevIdx]).toFloat();
        var dSy = (vecs[7][mi] - vecs[7][prevIdx]).toFloat();
        var dSz = (vecs[8][mi] - vecs[8][prevIdx]).toFloat();
        var driftMg = Math.sqrt(dSx * dSx + dSy * dSy + dSz * dSz).toFloat();

        var pathLenNorm = (preBufs[2][mi] - preBufs[2][prevIdx]).toFloat();
        var dNx = nxArr[mi] - nxArr[prevIdx];
        var dNy = nyArr[mi] - nyArr[prevIdx];
        var netDriftNorm = Math.sqrt(dNx * dNx + dNy * dNy).toFloat();
        var isMonotonicApproach = (radArr[prevIdx] > settleRad * 0.85 && netDriftNorm > monoLimitNorm && pathLenNorm > 0.01 && (netDriftNorm / pathLenNorm) >= 0.82);
        outMask[mi] = (meanR > settleRad || meanG > gdLimitMg || meanEn > lims[3] || gyroOut || driftMg > lims[5] || isMonotonicApproach);
    }

    var endMs = tsArr[effCount - 1];
    var scanStart = effCount - 1;
    while (scanStart > 4 && (endMs - tsArr[scanStart]) < 80) {
        scanStart = scanStart - 1;
    }
    var settleIdx = (scanStart < effCount - 3) ? scanStart : (effCount - 3);
    if (settleIdx < 1) { settleIdx = 1; }
    var priorPtr = scanStart - 1;
    for (var sIdx = scanStart; sIdx >= 1; sIdx--) {
        if (outMask[sIdx]) {
            if (priorPtr >= sIdx) { priorPtr = sIdx - 1; }
            while (priorPtr >= 0 && (tsArr[sIdx] - tsArr[priorPtr]) < 650) {
                priorPtr = priorPtr - 1;
            }
            if (priorPtr < 0 || outMask[priorPtr]) {
                var exactSettle = sIdx + 1;
                var searchFrom = sIdx;
                while (searchFrom > 1 && (tsArr[sIdx] - tsArr[searchFrom - 1]) <= 180) {
                    searchFrom = searchFrom - 1;
                }
                for (var m = searchFrom; m < effCount - 2; m++) {
                    var mAhead = m + 1;
                    while (mAhead < effCount - 2 && (tsArr[mAhead] - tsArr[m]) < 40) {
                        mAhead = mAhead + 1;
                    }
                    var gyM = hasGyroData ? gyMagArr[m] : 0.0;
                    var gyAhead = hasGyroData ? gyMagArr[mAhead] : 0.0;
                    if (radArr[m] <= settleRad && gdArr[m] <= gdLimitMg && gyM <= gyLimit && radArr[mAhead] <= settleRad && gdArr[mAhead] <= gdLimitMg && gyAhead <= gyLimit) {
                        exactSettle = m;
                        break;
                    }
                }
                settleIdx = exactSettle;
                break;
            }
        }
        settleIdx = sIdx;
    }
    if (settleIdx < 1) { settleIdx = 1; }
    if (settleIdx > effCount - 3) { settleIdx = (effCount >= 4) ? (effCount - 3) : 1; }
    return settleIdx;
}

(:typecheck(false))
function findPrepStartIndexSliding(
    vecs as Lang.Array,
    preBufs as Lang.Array,
    tsArr as Lang.Array<Lang.Number>,
    settleIdx as Lang.Number,
    faceRadiusCm as Lang.Float,
    isAutoShot as Lang.Boolean,
    anchorVec as Lang.Array<Lang.Float>,
    calZeroVec as Lang.Array<Lang.Number>?
) as Lang.Number {
    var nxArr = vecs[0] as Lang.Array<Lang.Float>;
    var nyArr = vecs[1] as Lang.Array<Lang.Float>;
    var gdArr = vecs[2] as Lang.Array<Lang.Float>;
    var pEn = preBufs[5] as Lang.Array<Lang.Float>;
    var pGyMag = preBufs[6] as Lang.Array<Lang.Float>;

    var hasRestingCal = false;
    var czX = 0.0;
    var czY = 0.0;
    var czZ = 0.0;
    if (calZeroVec != null && calZeroVec.size() == 3) {
        czX = calZeroVec[0].toFloat();
        czY = calZeroVec[1].toFloat();
        czZ = calZeroVec[2].toFloat();
        var czNorm = Math.sqrt(czX * czX + czY * czY + czZ * czZ).toFloat();
        if (czNorm >= 600.0 && czNorm <= 1350.0) {
            var dAnchor = Math.sqrt(
                (anchorVec[0] - czX) * (anchorVec[0] - czX) +
                (anchorVec[1] - czY) * (anchorVec[1] - czY) +
                (anchorVec[2] - czZ) * (anchorVec[2] - czZ)
            ).toFloat();
            hasRestingCal = (dAnchor >= 326.0);
        }
    }

    var maxPrepLookMs = isAutoShot ? 5000 : 10000;
    var earliestFloor = 0;
    for (var f = 0; f < settleIdx; f++) {
        if ((tsArr[settleIdx] - tsArr[f]) <= maxPrepLookMs) {
            earliestFloor = f;
            break;
        }
    }
    var prepStartIdx = earliestFloor;
    var sawActiveSweep = false;
    var oldest = settleIdx - 1;
    for (var pIdx = settleIdx - 1; pIdx >= earliestFloor; pIdx--) {
        if (oldest > pIdx) { oldest = pIdx; }
        var winStart = tsArr[pIdx] - 320;
        while (oldest > 0 && tsArr[oldest - 1] >= winStart) {
            oldest = oldest - 1;
        }
        var wN = (pIdx - oldest) + 1;
        var meanEn = (pEn[pIdx + 1] - pEn[oldest]) / wN;
        var meanGy = (pGyMag[pIdx + 1] - pGyMag[oldest]) / wN;
        var dtSpan = (tsArr[pIdx] - tsArr[oldest]).toFloat() / 1000.0;
        if (dtSpan < 0.05) { dtSpan = 0.05; }
        var sweepCmSec = (Math.sqrt(
            (nxArr[pIdx] - nxArr[oldest]) * (nxArr[pIdx] - nxArr[oldest]) +
            (nyArr[pIdx] - nyArr[oldest]) * (nyArr[pIdx] - nyArr[oldest])
        ).toFloat() * faceRadiusCm) / dtSpan;
        var dSx = (vecs[6][pIdx] - vecs[6][oldest]).toFloat();
        var dSy = (vecs[7][pIdx] - vecs[7][oldest]).toFloat();
        var dSz = (vecs[8][pIdx] - vecs[8][oldest]).toFloat();
        var gravShiftMg = Math.sqrt(dSx * dSx + dSy * dSy + dSz * dSz).toFloat();
        var returnedToCal = hasRestingCal && (Math.sqrt(
            (vecs[6][pIdx] - czX) * (vecs[6][pIdx] - czX) +
            (vecs[7][pIdx] - czY) * (vecs[7][pIdx] - czY) +
            (vecs[8][pIdx] - czZ) * (vecs[8][pIdx] - czZ)
        ).toFloat() <= 168.3);
        var armLoweredFromSetUp = (gdArr[pIdx] >= 229.4);

        if (meanGy >= 0.14 || meanEn >= 0.35 || sweepCmSec >= 9.0 || gravShiftMg >= 56.1) {
            sawActiveSweep = true;
        } else if (
            sawActiveSweep &&
            (tsArr[settleIdx] - tsArr[pIdx]) >= 450 &&
            ((armLoweredFromSetUp && meanGy < 0.10 && meanEn < 0.24 && sweepCmSec < 5.5 && gravShiftMg < 30.6) ||
             (returnedToCal && meanGy < 0.14 && gravShiftMg < 40.8))
        ) {
            prepStartIdx = (pIdx + 1 < settleIdx) ? (pIdx + 1) : (settleIdx - 1);
            break;
        }
        prepStartIdx = pIdx;
    }
    if (prepStartIdx >= settleIdx) { prepStartIdx = (settleIdx > 0) ? (settleIdx - 1) : 0; }
    return prepStartIdx;
}

(:typecheck(false))
function computeWeightedAimSwayAndMoa(
    vecs as Lang.Array,
    tsArr as Lang.Array<Lang.Number>,
    bounds as Lang.Array<Lang.Number>,
    geom as Lang.Array<Lang.Float>
) as Lang.Array<Lang.Float> {
    var nxArr = vecs[0] as Lang.Array<Lang.Float>;
    var nyArr = vecs[1] as Lang.Array<Lang.Float>;
    var settleIdx = bounds[0];
    var effCount = bounds[1];
    var releaseTimer = bounds[3];
    var faceRadiusCm = geom[0];
    var distCm = geom[1];

    var meanAimNx = 0.0;
    var meanAimNy = 0.0;
    var aimWSum = 0.0;
    for (var a0 = settleIdx; a0 < effCount; a0++) {
        var wA = (a0 > 0) ? ((tsArr[a0] - tsArr[a0 - 1]).toFloat() / 1000.0) : 0.04;
        if (wA < 0.002) { wA = 0.002; }
        if (wA > 0.12) { wA = 0.12; }
        meanAimNx = meanAimNx + nxArr[a0] * wA;
        meanAimNy = meanAimNy + nyArr[a0] * wA;
        aimWSum = aimWSum + wA;
    }
    if (aimWSum > 0.0001) {
        meanAimNx = meanAimNx / aimWSum;
        meanAimNy = meanAimNy / aimWSum;
    }
    var sumSqCm = 0.0;
    for (var a = settleIdx; a < effCount; a++) {
        var wS = (a > 0) ? ((tsArr[a] - tsArr[a - 1]).toFloat() / 1000.0) : 0.04;
        if (wS < 0.002) { wS = 0.002; }
        if (wS > 0.12) { wS = 0.12; }
        var cxCm = (nxArr[a] - meanAimNx) * faceRadiusCm;
        var cyCm = (nyArr[a] - meanAimNy) * faceRadiusCm;
        sumSqCm = sumSqCm + ((cxCm * cxCm) + (cyCm * cyCm)) * wS;
    }
    var swayCm = (aimWSum > 0.0001) ? Math.sqrt(sumSqCm / aimWSum).toFloat() : 1.5;
    if (swayCm < 0.3) { swayCm = 0.3; }
    if (swayCm > faceRadiusCm) { swayCm = faceRadiusCm; }
    var stabPct = (100.0 - ((swayCm / faceRadiusCm) * 82.0) + 0.5).toNumber();
    if (stabPct < 38) { stabPct = 38; }
    if (stabPct > 99) { stabPct = 99; }

    var critFrom = settleIdx;
    for (var cScan = effCount - 1; cScan >= settleIdx; cScan--) {
        if ((releaseTimer - tsArr[cScan]) <= 1500) {
            critFrom = cScan;
        }
    }
    var critMx = 0.0;
    var critMy = 0.0;
    var critWSum = 0.0;
    for (var c0 = critFrom; c0 < effCount; c0++) {
        var wC = (c0 > 0) ? ((tsArr[c0] - tsArr[c0 - 1]).toFloat() / 1000.0) : 0.04;
        if (wC < 0.002) { wC = 0.002; }
        if (wC > 0.12) { wC = 0.12; }
        critMx = critMx + nxArr[c0] * wC;
        critMy = critMy + nyArr[c0] * wC;
        critWSum = critWSum + wC;
    }
    if (critWSum > 0.0001) {
        critMx = critMx / critWSum;
        critMy = critMy / critWSum;
    }
    var critSqCm = 0.0;
    for (var c1 = critFrom; c1 < effCount; c1++) {
        var wC2 = (c1 > 0) ? ((tsArr[c1] - tsArr[c1 - 1]).toFloat() / 1000.0) : 0.04;
        if (wC2 < 0.002) { wC2 = 0.002; }
        if (wC2 > 0.12) { wC2 = 0.12; }
        var rxC = (nxArr[c1] - critMx) * faceRadiusCm;
        var ryC = (nyArr[c1] - critMy) * faceRadiusCm;
        critSqCm = critSqCm + ((rxC * rxC) + (ryC * ryC)) * wC2;
    }
    var critRmsCm = (critWSum > 0.0001) ? Math.sqrt(critSqCm / critWSum).toFloat() : swayCm;
    var holdMoa = (Math.atan2(critRmsCm, distCm).toFloat() * 3437.7468);
    if (holdMoa < 0.4) { holdMoa = 0.4; }
    if (holdMoa > 60.0) { holdMoa = 60.0; }
    return [stabPct.toFloat(), swayCm, holdMoa, meanAimNx, meanAimNy] as Lang.Array<Lang.Float>;
}

(:typecheck(false))
function boxcarGyroRad(arr, i as Lang.Number, n as Lang.Number, nG as Lang.Number) as Lang.Float {
    if (arr == null || nG <= 0) {
        return 0.0;
    }
    var gFrom = (i * nG) / n;
    var gTo = ((i + 1) * nG) / n;
    if (gTo <= gFrom) {
        gTo = gFrom + 1;
    }
    if (gTo > nG) {
        gTo = nG;
    }
    var sum = 0.0;
    var cnt = 0;
    for (var g = gFrom; g < gTo; g++) {
        if (arr[g] != null) {
            sum = sum + arr[g].toFloat();
            cnt = cnt + 1;
        }
    }
    return (cnt > 0) ? ((sum / cnt) * 0.0174533).toFloat() : 0.0;
}

function fmtSignedMs2(mgVal as Lang.Number) as Lang.String {
    var ms2 = mgVal.toFloat() * 0.00980665;
    var neg = (ms2 < 0.0);
    var absV = neg ? -ms2 : ms2;
    var scaled = (absV * 1000.0 + 0.5).toNumber();
    var whole = scaled / 1000;
    var frac = scaled % 1000;
    var pad = (frac < 10) ? "00" : ((frac < 100) ? "0" : "");
    return (neg ? "-" : "") + whole.toString() + "." + pad + frac.toString();
}

(:typecheck(false))
function pickFittingFont(dc as Graphics.Dc, txt as Lang.String, maxW as Lang.Number, f1, f2, f3) {
    if (f1 != null && dc.getTextWidthInPixels(txt, f1) <= maxW) {
        return f1;
    }
    if (f2 != null && dc.getTextWidthInPixels(txt, f2) <= maxW) {
        return f2;
    }
    return (f3 != null) ? f3 : Graphics.FONT_XTINY;
}

function drawCrispBox(
    dc as Graphics.Dc,
    x as Lang.Number,
    y as Lang.Number,
    bw as Lang.Number,
    bh as Lang.Number,
    rad as Lang.Number,
    fillCol as Lang.Number,
    borderCol as Lang.Number,
    strokePx as Lang.Number
) as Void {
    dc.setColor(fillCol, Graphics.COLOR_TRANSPARENT);
    dc.fillRoundedRectangle(x, y, bw, bh, rad);
    if (dc has :setPenWidth) {
        dc.setPenWidth(strokePx);
    }
    dc.setColor(borderCol, Graphics.COLOR_TRANSPARENT);
    dc.drawRoundedRectangle(x, y, bw, bh, rad);
    if (dc has :setPenWidth) {
        dc.setPenWidth(1);
    }
}

class Archery101010WatchDelegate extends WatchUi.BehaviorDelegate {
    private var mView as Archery101010WatchView;

    function initialize(view as Archery101010WatchView) {
        BehaviorDelegate.initialize();
        mView = view;
    }

    function onSelect() {
        try {
        mView.mConfirmExitUntilMs = 0;
        if (mView.screenIdx == 0) {
            if (mView.isCloudSynced) {
                mView.markUserActivity(true);
                mView.sendTelemetryPing();
                WatchUi.requestUpdate();
            } else {
                mView.regenerateWatchLinkCode();
            }
        } else if (mView.screenIdx == 1 && mView.analysisMode) {
            mView.toggleManualAnalysisFromHardware();
        } else if (mView.screenIdx == 1) {
            mView.incrementArrow(1, false);
        } else if (mView.screenIdx == 2) {
            // AUD-GAR-04: First Select enters cursor mode on Scorepad; subsequent Selects execute X..M, BORRAR (12), or SIG. TANDA (13)
            if (!mView.isPadCursorActive) {
                mView.isPadCursorActive = true;
                mView.markUserActivity(true);
                mView.safeVibrate([new Attention.VibeProfile(45, 30)]);
                WatchUi.requestUpdate();
            } else if (mView.selectedScoreIdx >= 0 && mView.selectedScoreIdx < 12) {
                var val = mView.scoreLabels[mView.selectedScoreIdx];
                mView.recordScoreInput(val);
            } else if (mView.selectedScoreIdx == 12) {
                mView.undoLastScore();
            } else if (mView.selectedScoreIdx == 13) {
                mView.advanceNextEnd();
            }
        } else if (mView.screenIdx == 3) {
            mView.markUserActivity(true);
            mView.sendTelemetryPing();
        } else if (mView.screenIdx == 4) {
            mView.requestSafeFinishSession();
        }
        } catch (exSel) {}
        return true;
    }

    function onNextPage() {
        mView.mConfirmExitUntilMs = 0;
        if (mView.screenIdx == 2 && mView.isPadCursorActive) {
            mView.selectedScoreIdx = (mView.selectedScoreIdx + 1) % 14;
            mView.markUserActivity(true);
            mView.safeVibrate([new Attention.VibeProfile(30, 20)]);
            WatchUi.requestUpdate();
            return true;
        }
        mView.isPadCursorActive = false;
        mView.mConfirmFinishUntilMs = 0;
        mView.mConfirmResetUntilMs = 0;
        mView.screenIdx = (mView.screenIdx + 1) % 5;
        mView.markUserActivity(false);
        WatchUi.requestUpdate();
        return true;
    }

    function onPreviousPage() {
        mView.mConfirmExitUntilMs = 0;
        if (mView.screenIdx == 2 && mView.isPadCursorActive) {
            mView.selectedScoreIdx = (mView.selectedScoreIdx + 13) % 14;
            mView.markUserActivity(true);
            mView.safeVibrate([new Attention.VibeProfile(30, 20)]);
            WatchUi.requestUpdate();
            return true;
        }
        mView.isPadCursorActive = false;
        mView.mConfirmFinishUntilMs = 0;
        mView.mConfirmResetUntilMs = 0;
        mView.screenIdx = (mView.screenIdx + 4) % 5;
        mView.markUserActivity(false);
        WatchUi.requestUpdate();
        return true;
    }

    function onSwipe(swipeEvent as WatchUi.SwipeEvent) {
        mView.mConfirmExitUntilMs = 0;
        var dir = swipeEvent.getDirection();
        if (dir == WatchUi.SWIPE_LEFT) {
            mView.isPadCursorActive = false;
            mView.mConfirmFinishUntilMs = 0;
            mView.mConfirmResetUntilMs = 0;
            mView.screenIdx = (mView.screenIdx + 1) % 5;
            mView.markUserActivity(false);
            WatchUi.requestUpdate();
            return true;
        } else if (dir == WatchUi.SWIPE_RIGHT) {
            if (mView.screenIdx == 2 && mView.isPadCursorActive) {
                mView.isPadCursorActive = false;
            } else {
                mView.mConfirmFinishUntilMs = 0;
                mView.mConfirmResetUntilMs = 0;
                mView.screenIdx = (mView.screenIdx + 4) % 5;
            }
            mView.markUserActivity(false);
            WatchUi.requestUpdate();
            return true;
        }
        return false;
    }

    function onBack() {
        var now = System.getTimer();
        if (mView.screenIdx == 2 && mView.isPadCursorActive) {
            mView.isPadCursorActive = false;
            mView.markUserActivity(false);
            WatchUi.requestUpdate();
            return true;
        }
        if (mView.screenIdx == 4 && ((mView.mConfirmFinishUntilMs > 0 && now < mView.mConfirmFinishUntilMs) || (mView.mConfirmResetUntilMs > 0 && now < mView.mConfirmResetUntilMs))) {
            mView.mConfirmFinishUntilMs = 0;
            mView.mConfirmResetUntilMs = 0;
            WatchUi.requestUpdate();
            return true;
        }
        if (mView.screenIdx > 0) {
            mView.isPadCursorActive = false;
            mView.screenIdx = mView.screenIdx - 1;
            mView.markUserActivity(false);
            WatchUi.requestUpdate();
            return true;
        }

        // AUD-GAR-08: Require double-Back confirmation on Screen 0 when arrowsCount > 0 (or queued items pending) before closing app
        if (mView.arrowsCount > 0 || mView.mPendingCmdQueue.size() > 0 || mView.manualAnalysisRecording) {
            if (now >= mView.mConfirmExitUntilMs) {
                mView.mConfirmExitUntilMs = now + 3500;
                mView.safeVibrate([new Attention.VibeProfile(55, 50)]);
                WatchUi.requestUpdate();
                return true;
            }
            mView.saveStateToStorage();
        }
        return false;
    }

    function onMenu() {
        mView.mConfirmExitUntilMs = 0;
        if (mView.screenIdx == 1 && !mView.analysisMode) {
            if (mView.arrowsCount > 0) {
                mView.incrementArrow(-1, false);
            }
            return true;
        }
        if (mView.screenIdx == 2) {
            if (!mView.isPadCursorActive) {
                mView.isPadCursorActive = true;
                mView.selectedScoreIdx = 12; // Jump directly to BORRAR / SIG. TANDA actions
            } else if (mView.selectedScoreIdx == 12) {
                mView.selectedScoreIdx = 13;
            } else {
                mView.selectedScoreIdx = 12;
            }
            mView.markUserActivity(true);
            WatchUi.requestUpdate();
            return true;
        }
        if (mView.screenIdx == 4) {
            mView.requestSafeResetSession();
            return true;
        }
        mView.markUserActivity(false);
        return true;
    }

    function onTap(clickEvent as WatchUi.ClickEvent) {
        try {
        mView.mConfirmExitUntilMs = 0;
        var coords = clickEvent.getCoordinates();
        if (coords.size() < 2) {
            return false;
        }
        var tx = coords[0];
        var ty = coords[1];
        var box = mView.mLayoutBox;
        var w = box[0];
        var h = box[1];
        var minDim = (w < h) ? w : h;
        var s = minDim / 240.0;
        var cx = w / 2;

        // Bottom pager dots tap switches screen
        if (ty >= (h - (28.0 * s))) {
            mView.isPadCursorActive = false;
            mView.mConfirmFinishUntilMs = 0;
            mView.mConfirmResetUntilMs = 0;
            mView.screenIdx = (mView.screenIdx + 1) % 5;
            mView.markUserActivity(false);
            WatchUi.requestUpdate();
            return true;
        }

        if (mView.screenIdx == 0) {
            if (ty >= (box[11] - 6) && ty <= (box[11] + box[12] + 8)) {
                if (mView.isCloudSynced) {
                    mView.markUserActivity(true);
                    mView.sendTelemetryPing();
                    WatchUi.requestUpdate();
                } else {
                    mView.regenerateWatchLinkCode();
                }
                return true;
            }
        } else if (mView.screenIdx == 1 && mView.analysisMode) {
            if (ty >= (mView.lastAnaRowY - 6) && ty <= (mView.lastAnaRowY + mView.lastAnaBtnH + 8)) {
                if (tx < (cx - (2.5 * s))) {
                    mView.startManualAnalysis(true);
                    return true;
                } else if (tx > (cx + (2.5 * s))) {
                    mView.stopManualAnalysis(true);
                    return true;
                }
            }
        } else if (mView.screenIdx == 1) {
            if (ty >= (114.0 * s) && ty <= (160.0 * s)) {
                if (tx < (cx - (2.5 * s))) {
                    if (mView.arrowsCount > 0) {
                        mView.incrementArrow(-1, false);
                    } else {
                        mView.markUserActivity(false);
                    }
                    return true;
                } else if (tx > (cx + (2.5 * s))) {
                    mView.incrementArrow(1, false);
                    return true;
                }
            } else if (ty > (160.0 * s) && ty < (h - (28.0 * s))) {
                mView.screenIdx = 3;
                mView.markUserActivity(false);
                WatchUi.requestUpdate();
                return true;
            }
        } else if (mView.screenIdx == 2) {
            var kStartX = box[2];
            var kStartY = box[3];
            var keyW = box[4];
            var keyH = box[5];
            var kGap = box[6];
            var halfGap = kGap / 2;

            for (var k = 0; k < 12; k++) {
                var r = k / 4;
                var c = k % 4;
                var kx = kStartX + c * (keyW + kGap);
                var ky = kStartY + r * (keyH + kGap);
                if (tx >= (kx - halfGap) && tx <= (kx + keyW + halfGap) && ty >= (ky - halfGap) && ty <= (ky + keyH + halfGap)) {
                    mView.selectedScoreIdx = k;
                    mView.recordScoreInput(mView.scoreLabels[k]);
                    return true;
                }
            }

            var actTop = box[7] - 3;
            var actBot = box[7] + box[8] + 4;
            if (ty >= actTop && ty <= actBot) {
                if (tx < cx) {
                    mView.undoLastScore();
                } else {
                    mView.advanceNextEnd();
                }
                return true;
            }
        } else if (mView.screenIdx == 3) {
            mView.markUserActivity(true);
            mView.sendTelemetryPing();
            return true;
        } else if (mView.screenIdx == 4) {
            if (ty >= (box[9] - 4) && ty <= (box[9] + box[10] + 6)) {
                if (tx < cx) {
                    mView.requestSafeResetSession();
                } else {
                    mView.requestSafeFinishSession();
                }
                return true;
            }
        }
        mView.markUserActivity(false);
        } catch (exTap) {}
        return false;
    }
}

class CommListener extends Communications.ConnectionListener {
    private var mParentView as Archery101010WatchView?;

    function initialize(view as Archery101010WatchView?) {
        ConnectionListener.initialize();
        mParentView = view;
    }

    function onComplete() {
        var pv = mParentView;
        if (pv != null && !pv.isBleConnected) {
            pv.isBleConnected = true;
            WatchUi.requestUpdate();
        }
    }

    function onError() {
        var pv = mParentView;
        if (pv != null && pv.isBleConnected) {
            pv.isBleConnected = false;
            WatchUi.requestUpdate();
        }
    }
}
