using Toybox.Application;
using Toybox.Application.Properties;
using Toybox.Activity;
using Toybox.ActivityMonitor;
using Toybox.Graphics;
using Toybox.Lang;
using Toybox.Math;
using Toybox.System;
using Toybox.Time;
using Toybox.Time.Gregorian;
using Toybox.WatchUi;

class Archery101010ProWatchFaceApp extends Application.AppBase {
    private var mView as Archery101010ProWatchFaceView?;

    function initialize() {
        AppBase.initialize();
    }

    function getInitialView() as [WatchUi.Views] or [WatchUi.Views, WatchUi.InputDelegates] {
        mView = new Archery101010ProWatchFaceView();
        return [mView];
    }

    function onSettingsChanged() as Void {
        if (mView != null) {
            mView.loadSettings();
            WatchUi.requestUpdate();
        }
    }
}

class Archery101010ProWatchFaceView extends WatchUi.WatchFace {
    private var mLogo as WatchUi.BitmapResource?;
    private var mThemeId as Lang.Number = 0;
    private var mShowSeconds as Lang.Boolean = true;
    private var mIsSleeping as Lang.Boolean = false;

    function initialize() {
        WatchFace.initialize();
        loadSettings();
    }

    function onLayout(dc as Graphics.Dc) as Void {
        try {
            mLogo = WatchUi.loadResource(Rez.Drawables.Logo101010) as WatchUi.BitmapResource;
        } catch (ex) {
            mLogo = null;
        }
    }

    function onExitSleep() as Void {
        mIsSleeping = false;
        WatchUi.requestUpdate();
    }

    function onEnterSleep() as Void {
        mIsSleeping = true;
        WatchUi.requestUpdate();
    }

    function loadSettings() as Void {
        try {
            var t = Properties.getValue("ThemeId");
            if (t != null && t instanceof Lang.Number) {
                mThemeId = t;
            }
            var s = Properties.getValue("ShowSeconds");
            if (s != null && s instanceof Lang.Boolean) {
                mShowSeconds = s;
            }
        } catch (ex) {
            mThemeId = 0;
            mShowSeconds = true;
        }
        if (mThemeId < 0 || mThemeId > 3) {
            mThemeId = 0;
        }
    }

    function onUpdate(dc as Graphics.Dc) as Void {
        if (dc has :setAntiAlias) {
            dc.setAntiAlias(true);
        }
        var w = dc.getWidth();
        var h = dc.getHeight();
        var cx = w / 2;
        var cy = h / 2;
        var r = ((w < h) ? w : h) / 2;

        // Clear to pure OLED black
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
        dc.clear();

        // 1. Background target geometry per theme
        if (mThemeId == 0) {
            drawThemeOfficialTarget(dc, cx, cy, r);
            drawHourNumerals(dc, cx, cy, r);
        } else if (mThemeId == 1) {
            drawThemeSpotDual(dc, cx, cy, r);
            drawHourNumerals(dc, cx, cy, r);
        } else if (mThemeId == 2) {
            drawThemeStealthOled(dc, cx, cy, r);
            drawStealthTicks(dc, cx, cy, r);
        } else {
            drawThemeTripleSpot(dc, cx, cy, r);
            drawHourNumerals(dc, cx, cy, r);
        }

        // 2. Official 101010 Logo Pill (+15% larger)
        drawLogoPill(dc, cx, cy, r);

        // 3. Live Telemetry Widgets (HR, Date, Battery, Steps, Digital Time)
        var hrVal = readHeartRate();
        var batPct = readBatteryPct();
        var dateStr = readShortDate();
        if (mThemeId == 1) {
            drawDigitalDualBox(dc, cx, cy, r, hrVal, dateStr, batPct);
        } else if (mThemeId == 2) {
            drawStealthSubDials(dc, cx, cy, r, hrVal, batPct);
            drawStepsBottomPill(dc, cx, cy, r, readStepsShort(), dateStr);
        } else {
            drawStandardBottomPill(dc, cx, cy, r, hrVal, dateStr, batPct);
        }

        // 4. Sculpted Sword Hands + Counterbalanced Seconds Needle
        var secColor = (mThemeId == 0 || mThemeId == 2) ? 0x00A8F3 : 0xFFE500;
        drawClockHands(dc, cx, cy, r, secColor);
    }

    // THEME 0: 01 · DIANA OFICIAL 1-10 (Solid Competition Target — crisp antialiased rings)
    private function drawThemeOfficialTarget(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var tr = (r * 74) / 100;
        var ringPen = (r >= 170) ? 2 : 1;
        dc.setPenWidth(ringPen);
        // White 1-2
        dc.setColor(0xF1F3F6, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, tr);
        dc.setColor(0x111318, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, tr);
        dc.drawCircle(cx, cy, (tr * 90) / 100);
        // Black 3-4
        dc.setColor(0x13161C, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 80) / 100);
        dc.setColor(0x64748B, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 70) / 100);
        // Blue 5-6
        dc.setColor(0x009FE3, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 60) / 100);
        dc.setColor(0x111318, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 60) / 100);
        dc.drawCircle(cx, cy, (tr * 50) / 100);
        // Red 7-8
        dc.setColor(0xE31E24, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 40) / 100);
        dc.setColor(0x111318, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 40) / 100);
        dc.drawCircle(cx, cy, (tr * 30) / 100);
        // Gold 9-10-X
        dc.setColor(0xFFD400, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 20) / 100);
        dc.setColor(0x111318, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 20) / 100);
        dc.drawCircle(cx, cy, (tr * 10) / 100);
        dc.setPenWidth(1);
    }

    // THEME 1: 02 · SPOT 6-10 DUAL (Large 5-ring competition center — crisp antialiased rings)
    private function drawThemeSpotDual(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var tr = (r * 73) / 100;
        var ringPen = (r >= 170) ? 2 : 1;
        dc.setPenWidth(ringPen);
        // Blue 6
        dc.setColor(0x009FE3, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, tr);
        dc.setColor(0x111318, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, tr);
        // Red 7-8
        dc.setColor(0xE31E24, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 80) / 100);
        dc.setColor(0x111318, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 80) / 100);
        dc.drawCircle(cx, cy, (tr * 60) / 100);
        // Gold 9-10-X
        dc.setColor(0xFFD400, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 40) / 100);
        dc.setColor(0x111318, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 40) / 100);
        dc.drawCircle(cx, cy, (tr * 20) / 100);
        dc.drawCircle(cx, cy, (tr * 10) / 100);
        dc.setPenWidth(1);
    }

    // THEME 2: 03 · SIGILO OLED PRO (Dark Matte OLED Stealth Target, NO hour numerals)
    private function drawThemeStealthOled(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var tr = (r * 80) / 100;
        var ringPen = (r >= 170) ? 2 : 1;
        dc.setPenWidth(ringPen);
        // Midnight Blue outer rings
        dc.setColor(0x06101B, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, tr);
        dc.setColor(0x0077B6, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, tr);
        dc.drawCircle(cx, cy, (tr * 82) / 100);
        // Dark Crimson middle rings
        dc.setColor(0x1C080B, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 64) / 100);
        dc.setColor(0x9E202B, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 64) / 100);
        dc.drawCircle(cx, cy, (tr * 46) / 100);
        // Muted Gold inner rings
        dc.setColor(0x262005, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (tr * 28) / 100);
        dc.setColor(0xD4B800, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, (tr * 28) / 100);
        dc.drawCircle(cx, cy, (tr * 14) / 100);
        dc.setPenWidth(1);
    }

    // THEME 3: 04 · TRIPLE SPOT TÁCTICO (Authentic Vegas 3-Spot Triangle)
    private function drawThemeTripleSpot(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var mr = (r * 21) / 100;
        drawMiniSpot(dc, cx, cy - ((r * 26) / 100), mr, r);
        drawMiniSpot(dc, cx - ((r * 29) / 100), cy + ((r * 19) / 100), mr, r);
        drawMiniSpot(dc, cx + ((r * 29) / 100), cy + ((r * 19) / 100), mr, r);
    }

    private function drawMiniSpot(dc as Graphics.Dc, mx as Lang.Number, my as Lang.Number, mr as Lang.Number, r as Lang.Number) as Void {
        var ringPen = (r >= 170) ? 2 : 1;
        dc.setPenWidth(ringPen);
        dc.setColor(0x009FE3, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(mx, my, mr);
        dc.setColor(0xE31E24, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(mx, my, (mr * 78) / 100);
        dc.setColor(0xFFD400, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(mx, my, (mr * 42) / 100);
        dc.setColor(0x111318, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(mx, my, mr);
        dc.drawCircle(mx, my, (mr * 78) / 100);
        dc.drawCircle(mx, my, (mr * 42) / 100);
        dc.drawCircle(mx, my, (mr * 20) / 100);
        dc.setPenWidth(1);
    }

    // 1..12 Hour Numerals on Themes 0, 1, 3 (Tricolor Cardinals matching 101010 DNA)
    private function drawHourNumerals(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var rNum = (r * 87) / 100;
        var fontCard = (r >= 170) ? Graphics.FONT_XTINY : Graphics.FONT_XTINY;
        for (var h = 1; h <= 12; h++) {
            var rad = ((h * 30.0 - 90.0) * Math.PI) / 180.0;
            var nx = cx + (Math.cos(rad) * rNum).toNumber();
            var ny = cy + (Math.sin(rad) * rNum).toNumber();
            var col = 0xCBD5E1;
            if (h == 12) { col = 0xFFE500; }
            else if (h == 3) { col = 0x00A8F3; }
            else if (h == 6) { col = 0xFFFFFF; }
            else if (h == 9) { col = 0xFF2E2E; }
            dc.setColor(col, Graphics.COLOR_TRANSPARENT);
            dc.drawText(nx, ny, fontCard, h.toString(), Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }
    }

    // Clean Horological Ticks WITHOUT Numerals for Theme 2 (03 · SIGILO OLED PRO)
    private function drawStealthTicks(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var rOut = r - 4;
        for (var i = 0; i < 60; i++) {
            var isCard = (i % 15 == 0);
            var isHour = (i % 5 == 0);
            var len = isCard ? ((r * 10) / 100) : (isHour ? ((r * 6) / 100) : ((r * 3) / 100));
            var rIn = rOut - len;
            var rad = ((i * 6.0 - 90.0) * Math.PI) / 180.0;
            var x1 = cx + (Math.cos(rad) * rIn).toNumber();
            var y1 = cy + (Math.sin(rad) * rIn).toNumber();
            var x2 = cx + (Math.cos(rad) * rOut).toNumber();
            var y2 = cy + (Math.sin(rad) * rOut).toNumber();
            var col = isHour ? 0x94A3B8 : 0x334155;
            if (i == 0) { col = 0xFFE500; }
            else if (i == 15) { col = 0x00A8F3; }
            else if (i == 30) { col = 0xFFFFFF; }
            else if (i == 45) { col = 0xFF1E1E; }
            dc.setColor(col, Graphics.COLOR_TRANSPARENT);
            dc.setPenWidth(isCard ? 3 : (isHour ? 2 : 1));
            dc.drawLine(x1, y1, x2, y2);
        }
        dc.setPenWidth(1);
    }

    // Official 101010 Logo Pill (+15% Larger, crisp 2px border)
    private function drawLogoPill(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number) as Void {
        var pillY = (mThemeId == 2) ? (cy - ((r * 64) / 100)) : (cy - ((r * 58) / 100));
        if (mLogo != null) {
            var lw = mLogo.getWidth();
            var lh = mLogo.getHeight();
            var pw = lw + 22;
            var ph = lh + 12;
            dc.setColor(0x06080C, Graphics.COLOR_TRANSPARENT);
            dc.fillRoundedRectangle(cx - pw / 2, pillY - ph / 2, pw, ph, ph / 2);
            dc.setPenWidth((r >= 170) ? 2 : 1);
            dc.setColor(0x475569, Graphics.COLOR_TRANSPARENT);
            dc.drawRoundedRectangle(cx - pw / 2, pillY - ph / 2, pw, ph, ph / 2);
            dc.setPenWidth(1);
            dc.drawBitmap(cx - lw / 2, pillY - lh / 2, mLogo);
        }
    }

    // Dynamic Zero-Overlap Bottom Telemetry Pill (measured with dc.getTextWidthInPixels)
    private function drawStandardBottomPill(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number, hrVal as Lang.Number, dateStr as Lang.String, batPct as Lang.Number) as Void {
        var font = Graphics.FONT_XTINY;
        var fh = dc.getFontHeight(font);
        var py = cy + ((r * 56) / 100);

        var hrTxt = (hrVal > 0) ? hrVal.toString() : "--";
        var batTxt = batPct.toString() + "%";
        var dotR = (r >= 170) ? 4 : 3;
        var dotGap = (r >= 170) ? 6 : 4;
        var sepGap = (r >= 170) ? 18 : 11;
        var padX = (r >= 170) ? 18 : 11;

        var wHrNum = dc.getTextWidthInPixels(hrTxt, font);
        var wHrBlock = (dotR * 2) + dotGap + wHrNum;
        var wDate = dc.getTextWidthInPixels(dateStr, font);
        var wBat = dc.getTextWidthInPixels(batTxt, font);

        var contentW = wHrBlock + sepGap + wDate + sepGap + wBat;
        var pw = contentW + (padX * 2);
        var ph = fh + ((r >= 170) ? 10 : 6);

        dc.setColor(0x06080C, Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(cx - pw / 2, py - ph / 2, pw, ph, ph / 2);
        dc.setPenWidth((r >= 170) ? 2 : 1);
        dc.setColor(0x475569, Graphics.COLOR_TRANSPARENT);
        dc.drawRoundedRectangle(cx - pw / 2, py - ph / 2, pw, ph, ph / 2);
        dc.setPenWidth(1);

        var curX = cx - (contentW / 2);

        // 1. Live Heart Rate indicator dot + BPM number (zero overlap!)
        dc.setColor(0xFF2E2E, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(curX + dotR, py, dotR);
        curX += (dotR * 2) + dotGap;
        dc.drawText(curX, py, font, hrTxt, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        curX += wHrNum;

        // Separator 1
        dc.setColor(0x64748B, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(curX + (sepGap / 2), py, (r >= 170) ? 2 : 1);
        curX += sepGap;

        // 2. Short Date
        dc.setColor(0xFFFFFF, Graphics.COLOR_TRANSPARENT);
        dc.drawText(curX, py, font, dateStr, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        curX += wDate;

        // Separator 2
        dc.setColor(0x64748B, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(curX + (sepGap / 2), py, (r >= 170) ? 2 : 1);
        curX += sepGap;

        // 3. Battery %
        dc.setColor(0xFFE500, Graphics.COLOR_TRANSPARENT);
        dc.drawText(curX, py, font, batTxt, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    // Dynamic Zero-Overlap Digital Dual Box (measured font heights & widths)
    private function drawDigitalDualBox(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number, hrVal as Lang.Number, dateStr as Lang.String, batPct as Lang.Number) as Void {
        var now = System.getClockTime();
        var hr = now.hour;
        if (!System.getDeviceSettings().is24Hour) {
            hr = hr % 12;
            if (hr == 0) { hr = 12; }
        }
        var timeStr = hr.format("%02d") + ":" + now.min.format("%02d");
        var timeFont = Graphics.FONT_SMALL;
        var metaFont = Graphics.FONT_XTINY;
        var hTime = dc.getFontHeight(timeFont);
        var hMeta = dc.getFontHeight(metaFont);

        var hrPart = (hrVal > 0) ? hrVal.toString() : "--";
        var meta = dateStr + " · " + hrPart + " · " + batPct.toString() + "%";
        var wTime = dc.getTextWidthInPixels(timeStr, timeFont);
        var wMeta = dc.getTextWidthInPixels(meta, metaFont);

        var padX = (r >= 170) ? 20 : 12;
        var padY = (r >= 170) ? 8 : 5;
        var vGap = (r >= 170) ? 4 : 2;
        var bw = ((wTime > wMeta) ? wTime : wMeta) + (padX * 2);
        var bh = hTime + hMeta + vGap + (padY * 2);
        var py = cy + ((r * 48) / 100);

        dc.setColor(0x06080C, Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(cx - bw / 2, py - bh / 2, bw, bh, 12);
        dc.setPenWidth((r >= 170) ? 2 : 1);
        dc.setColor(0x475569, Graphics.COLOR_TRANSPARENT);
        dc.drawRoundedRectangle(cx - bw / 2, py - bh / 2, bw, bh, 12);
        dc.setPenWidth(1);

        var topY = (py - (bh / 2)) + padY + (hTime / 2);
        var botY = (py + (bh / 2)) - padY - (hMeta / 2);

        dc.setColor(0xFFFFFF, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, topY, timeFont, timeStr, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(0xCBD5E1, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, botY, metaFont, meta, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    // Crisp Sub-Dials with Zero Vertical Text Touching
    private function drawStealthSubDials(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number, hrVal as Lang.Number, batPct as Lang.Number) as Void {
        var sr = (r * 23) / 100;
        var offX = (r * 48) / 100;
        var font = Graphics.FONT_XTINY;
        var fh = dc.getFontHeight(font);
        var dyTop = (fh * 40) / 100;
        var dyBot = (fh * 44) / 100;
        var ringPen = (r >= 170) ? 3 : 2;

        // Left sub-dial: BPM
        dc.setColor(0x06080C, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx - offX, cy, sr);
        dc.setColor(0xFF1E1E, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(ringPen);
        dc.drawCircle(cx - offX, cy, sr);
        dc.setPenWidth(1);
        dc.drawText(cx - offX, cy - dyTop, font, (hrVal > 0) ? hrVal.toString() : "--", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(0x94A3B8, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx - offX, cy + dyBot, font, "BPM", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        // Right sub-dial: BAT
        dc.setColor(0x06080C, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx + offX, cy, sr);
        dc.setColor(0xFFE500, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(ringPen);
        dc.drawCircle(cx + offX, cy, sr);
        dc.setPenWidth(1);
        dc.drawText(cx + offX, cy - dyTop, font, batPct.toString() + "%", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.setColor(0x94A3B8, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx + offX, cy + dyBot, font, "BAT", Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    // Dynamic Zero-Overlap Steps + Date Pill
    private function drawStepsBottomPill(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number, stepsStr as Lang.String, dateStr as Lang.String) as Void {
        var font = Graphics.FONT_XTINY;
        var fh = dc.getFontHeight(font);
        var py = cy + ((r * 62) / 100);
        var sepGap = (r >= 170) ? 18 : 11;
        var padX = (r >= 170) ? 18 : 12;

        var wSteps = dc.getTextWidthInPixels(stepsStr, font);
        var wDate = dc.getTextWidthInPixels(dateStr, font);
        var contentW = wSteps + sepGap + wDate;
        var pw = contentW + (padX * 2);
        var ph = fh + ((r >= 170) ? 10 : 6);

        dc.setColor(0x06080C, Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(cx - pw / 2, py - ph / 2, pw, ph, ph / 2);
        dc.setPenWidth((r >= 170) ? 2 : 1);
        dc.setColor(0x475569, Graphics.COLOR_TRANSPARENT);
        dc.drawRoundedRectangle(cx - pw / 2, py - ph / 2, pw, ph, ph / 2);
        dc.setPenWidth(1);

        var curX = cx - (contentW / 2);
        dc.setColor(0x00A8F3, Graphics.COLOR_TRANSPARENT);
        dc.drawText(curX, py, font, stepsStr, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
        curX += wSteps;

        dc.setColor(0x64748B, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(curX + (sepGap / 2), py, (r >= 170) ? 2 : 1);
        curX += sepGap;

        dc.setColor(0xFFFFFF, Graphics.COLOR_TRANSPARENT);
        dc.drawText(curX, py, font, dateStr, Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    // Sculpted Horological Sword Hands + Counterbalanced Seconds Needle (upgraded AMOLED sharpness)
    private function drawClockHands(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, r as Lang.Number, secColor as Lang.Number) as Void {
        var now = System.getClockTime();
        var hourAngle = (((now.hour % 12) + (now.min / 60.0)) * 30.0 - 90.0) * Math.PI / 180.0;
        var minAngle = ((now.min + (now.sec / 60.0)) * 6.0 - 90.0) * Math.PI / 180.0;

        // Hour Sword Hand (bolder on AMOLED for razor-sharp antialiasing)
        drawSwordHand(dc, cx, cy, hourAngle, (r * 48) / 100, (r * 10) / 100, (r >= 170) ? 9.0 : 5.5);
        // Minute Sword Hand
        drawSwordHand(dc, cx, cy, minAngle, (r * 68) / 100, (r * 12) / 100, (r >= 170) ? 7.0 : 4.5);

        // Counterbalanced Seconds Needle (active mode only for OLED battery savings)
        if (mShowSeconds && !mIsSleeping && mThemeId != 2) {
            var secAngle = (now.sec * 6.0 - 90.0) * Math.PI / 180.0;
            var cosS = Math.cos(secAngle);
            var sinS = Math.sin(secAngle);
            var tipLen = (r * 73) / 100;
            var tailLen = (r * 16) / 100;
            var x1 = cx - (cosS * tailLen).toNumber();
            var y1 = cy - (sinS * tailLen).toNumber();
            var x2 = cx + (cosS * tipLen).toNumber();
            var y2 = cy + (sinS * tipLen).toNumber();
            dc.setColor(0x06080C, Graphics.COLOR_TRANSPARENT);
            dc.setPenWidth((r >= 170) ? 5 : 4);
            dc.drawLine(x1, y1, x2, y2);
            dc.setColor(secColor, Graphics.COLOR_TRANSPARENT);
            dc.setPenWidth((r >= 170) ? 3 : 2);
            dc.drawLine(x1, y1, x2, y2);
            dc.fillCircle(cx - (cosS * ((r * 11) / 100)).toNumber(), cy - (sinS * ((r * 11) / 100)).toNumber(), (r >= 170) ? 4 : 3);
            dc.setPenWidth(1);
        }

        // Machined Center Cap
        var capR = (r >= 170) ? 9 : 6;
        dc.setColor(0x06080C, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, capR);
        dc.setPenWidth((r >= 170) ? 2 : 1);
        dc.setColor(0xFFFFFF, Graphics.COLOR_TRANSPARENT);
        dc.drawCircle(cx, cy, capR);
        dc.setPenWidth(1);
        dc.setColor(secColor, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, (capR >= 9) ? 4 : 2);
    }

    private function drawSwordHand(dc as Graphics.Dc, cx as Lang.Number, cy as Lang.Number, angle as Lang.Float or Lang.Double, len as Lang.Number, tail as Lang.Number, halfW as Lang.Float) as Void {
        var c = Math.cos(angle);
        var s = Math.sin(angle);
        var px = -s;
        var py = c;
        var shoulder = (len * 74) / 100;

        // Outer Obsidian Sword Body
        var outerPts = [
            [cx + (c * len).toNumber(), cy + (s * len).toNumber()],
            [cx + (c * shoulder + px * halfW).toNumber(), cy + (s * shoulder + py * halfW).toNumber()],
            [cx - (c * tail - px * (halfW * 0.72)).toNumber(), cy - (s * tail - py * (halfW * 0.72)).toNumber()],
            [cx - (c * tail + px * (halfW * 0.72)).toNumber(), cy - (s * tail + py * (halfW * 0.72)).toNumber()],
            [cx + (c * shoulder - px * halfW).toNumber(), cy + (s * shoulder - py * halfW).toNumber()]
        ];
        dc.setColor(0x06080C, Graphics.COLOR_TRANSPARENT);
        dc.fillPolygon(outerPts);

        // Inner White Lume Channel
        var inW = halfW * 0.45;
        var inTip = (len * 90) / 100;
        var inPts = [
            [cx + (c * inTip).toNumber(), cy + (s * inTip).toNumber()],
            [cx + (c * shoulder + px * inW).toNumber(), cy + (s * shoulder + py * inW).toNumber()],
            [cx + (c * 8 + px * (inW * 0.75)).toNumber(), cy + (s * 8 + py * (inW * 0.75)).toNumber()],
            [cx + (c * 8 - px * (inW * 0.75)).toNumber(), cy + (s * 8 - py * (inW * 0.75)).toNumber()],
            [cx + (c * shoulder - px * inW).toNumber(), cy + (s * shoulder - py * inW).toNumber()]
        ];
        dc.setColor(0xFFFFFF, Graphics.COLOR_TRANSPARENT);
        dc.fillPolygon(inPts);
    }

    private function readHeartRate() as Lang.Number {
        try {
            var actInfo = Activity.getActivityInfo();
            if (actInfo != null && actInfo.currentHeartRate != null && actInfo.currentHeartRate > 0) {
                return actInfo.currentHeartRate;
            }
            if (ActivityMonitor has :getHeartRateHistory) {
                var iter = ActivityMonitor.getHeartRateHistory(1, true);
                if (iter != null) {
                    var sample = iter.next();
                    if (sample != null && sample.heartRate != ActivityMonitor.INVALID_HR_SAMPLE && sample.heartRate > 0) {
                        return sample.heartRate;
                    }
                }
            }
        } catch (ex) {}
        return 0;
    }

    private function readBatteryPct() as Lang.Number {
        try {
            var stats = System.getSystemStats();
            if (stats != null && stats.battery != null) {
                return (stats.battery + 0.5).toNumber();
            }
        } catch (ex) {}
        return 100;
    }

    private function readShortDate() as Lang.String {
        var info = Gregorian.info(Time.now(), Time.FORMAT_SHORT);
        var days = ["DOM", "LUN", "MAR", "MIE", "JUE", "VIE", "SAB"];
        var dIdx = info.day_of_week - 1;
        if (dIdx < 0 || dIdx > 6) { dIdx = 0; }
        return days[dIdx] + " " + info.day.toString();
    }

    private function readStepsShort() as Lang.String {
        try {
            var mon = ActivityMonitor.getInfo();
            if (mon != null && mon.steps != null) {
                var st = mon.steps;
                if (st >= 1000) {
                    return (st / 1000.0).format("%.1f") + "k";
                }
                return st.toString();
            }
        } catch (ex) {}
        return "0";
    }
}
