/* Same rules as ~/Documents/.vault/btc-signal/signal.py.
   A call is a readout. This page never sends an order.
   The 1-second frame is a Kraken spot trade tape. It does not feed the call. */
(function (factory) {
    const api = factory();
    if (typeof module !== "undefined" && module.exports) module.exports = api;
    if (typeof window !== "undefined") {
        window.Desk = api;
        window.addEventListener("DOMContentLoaded", function () {
            api.mount(document);
        });
    }
})(function () {
    const EMA_FAST = 21;
    const EMA_SLOW = 55;
    const RSI_PERIOD = 14;
    const ATR_PERIOD = 14;
    const ADX_PERIOD = 14;
    const ADX_MIN = 25;
    const EMA_TAG = 0.001;
    const RSI_LONG = [35, 55];
    const RSI_SHORT = [45, 65];
    const STOP_ATR = 1.5;
    const SUPPORT_WING = 4;
    const SUPPORT_NEAR = 0.0015;
    const SUPPORT_PAD_ATR = 0.25;
    const FRAMES = {
        "1s": { interval: "1s", seconds: 1, higher: null, higherSeconds: 60, bars: 180, stream: true },
        "1m": { interval: 1, seconds: 60, higher: 15, higherSeconds: 900, bars: 120 },
        "15m": { interval: 15, seconds: 900, higher: 240, higherSeconds: 14400, bars: 96 },
        "1h": { interval: 60, seconds: 3600, higher: 240, higherSeconds: 14400, bars: 96 },
        "4h": { interval: 240, seconds: 14400, higher: 1440, higherSeconds: 86400, bars: 96 },
        "1D": { interval: 1440, seconds: 86400, higher: 1440, higherSeconds: 86400, bars: 120 },
    };
    const TAPE_KEEP = 8000;
    const SECOND_KEEP = 900;
    const TZ = "America/New_York";

    const DAY_FAST = 21;
    const DAY_SLOW = 200;

    function sma(values, period) {
        const out = new Array(values.length).fill(null);
        if (values.length < period || period < 1) return out;
        let sum = 0;
        for (let i = 0; i < period; i++) sum += values[i];
        out[period - 1] = sum / period;
        for (let i = period; i < values.length; i++) {
            sum += values[i] - values[i - period];
            out[i] = sum / period;
        }
        return out;
    }

    function dailyLine(days, period, extendTo, fromTime) {
        const averages = sma(days.map(function (day) { return day.close; }), period);
        const points = [];
        let prior = null;
        for (let i = 0; i < days.length; i++) {
            if (averages[i] == null) continue;
            const point = { time: days[i].time, value: averages[i] };
            if (fromTime && point.time < fromTime) {
                prior = point;
                continue;
            }
            if (prior) {
                if (point.time > fromTime) points.push({ time: fromTime, value: prior.value });
                prior = null;
            }
            points.push(point);
        }
        if (!points.length && prior) {
            points.push({ time: fromTime, value: prior.value });
        }
        if (points.length && extendTo > points[points.length - 1].time) {
            points.push({ time: extendTo, value: points[points.length - 1].value });
        }
        return points;
    }

    function ema(values, period) {
        const out = new Array(values.length).fill(null);
        if (values.length < period || period < 1) return out;
        const k = 2 / (period + 1);
        let prev = 0;
        for (let i = 0; i < period; i++) prev += values[i];
        prev /= period;
        out[period - 1] = prev;
        for (let i = period; i < values.length; i++) {
            prev = values[i] * k + prev * (1 - k);
            out[i] = prev;
        }
        return out;
    }

    function rsi(closes, period) {
        const out = new Array(closes.length).fill(null);
        if (closes.length <= period) return out;
        let gains = 0;
        let losses = 0;
        for (let i = 1; i <= period; i++) {
            const delta = closes[i] - closes[i - 1];
            gains += Math.max(delta, 0);
            losses += Math.max(-delta, 0);
        }
        let avgGain = gains / period;
        let avgLoss = losses / period;
        const reading = function (gain, loss) {
            if (loss === 0) return 100;
            const rs = gain / loss;
            return 100 - 100 / (1 + rs);
        };
        out[period] = reading(avgGain, avgLoss);
        for (let i = period + 1; i < closes.length; i++) {
            const delta = closes[i] - closes[i - 1];
            avgGain = (avgGain * (period - 1) + Math.max(delta, 0)) / period;
            avgLoss = (avgLoss * (period - 1) + Math.max(-delta, 0)) / period;
            out[i] = reading(avgGain, avgLoss);
        }
        return out;
    }

    function atr(candles, period) {
        const out = new Array(candles.length).fill(null);
        if (candles.length <= period) return out;
        const trs = [];
        for (let i = 1; i < candles.length; i++) {
            const prev = candles[i - 1].close;
            const bar = candles[i];
            trs.push(Math.max(bar.high - bar.low, Math.abs(bar.high - prev), Math.abs(bar.low - prev)));
        }
        let prevAtr = 0;
        for (let i = 0; i < period; i++) prevAtr += trs[i];
        prevAtr /= period;
        out[period] = prevAtr;
        for (let i = period; i < trs.length; i++) {
            prevAtr = (prevAtr * (period - 1) + trs[i]) / period;
            out[i + 1] = prevAtr;
        }
        return out;
    }

    function direction(fast, slow) {
        if (fast > slow) return "LONG";
        if (fast < slow) return "SHORT";
        return "RANGE";
    }

    function regime(close, fast, slow, adxValue) {
        if (adxValue == null || adxValue <= ADX_MIN) return "RANGE";
        return direction(fast, slow);
    }

    function adx(candles, period) {
        const length = period || ADX_PERIOD;
        const out = new Array(candles.length).fill(null);
        if (length < 1 || candles.length <= length * 2) return out;
        const trs = [];
        const plus = [];
        const minus = [];
        for (let i = 1; i < candles.length; i++) {
            const bar = candles[i];
            const prev = candles[i - 1];
            trs.push(Math.max(bar.high - bar.low, Math.abs(bar.high - prev.close), Math.abs(bar.low - prev.close)));
            const up = bar.high - prev.high;
            const down = prev.low - bar.low;
            plus.push(up > down && up > 0 ? up : 0);
            minus.push(down > up && down > 0 ? down : 0);
        }
        function wilder(values) {
            const smoothed = new Array(values.length).fill(null);
            let total = 0;
            for (let i = 0; i < length; i++) total += values[i];
            smoothed[length - 1] = total;
            for (let i = length; i < values.length; i++) {
                total = total - total / length + values[i];
                smoothed[i] = total;
            }
            return smoothed;
        }
        const trS = wilder(trs);
        const plusS = wilder(plus);
        const minusS = wilder(minus);
        const dx = new Array(trs.length).fill(null);
        for (let i = length - 1; i < trs.length; i++) {
            if (!trS[i]) continue;
            const plusDi = 100 * plusS[i] / trS[i];
            const minusDi = 100 * minusS[i] / trS[i];
            const denom = plusDi + minusDi;
            dx[i] = denom === 0 ? 0 : 100 * Math.abs(plusDi - minusDi) / denom;
        }
        const first = 2 * length - 2;
        const window = dx.slice(length - 1, first + 1);
        if (window.length < length || window.some(function (value) { return value == null; })) return out;
        let reading = window.reduce(function (sum, value) { return sum + value; }, 0) / length;
        out[first + 1] = reading;
        for (let i = first + 1; i < dx.length; i++) {
            if (dx[i] == null) continue;
            reading = (reading * (length - 1) + dx[i]) / length;
            out[i + 1] = reading;
        }
        return out;
    }

    function levels(side, price, barAtr) {
        const risk = STOP_ATR * barAtr;
        if (side === "LONG") return { invalid: price - risk, reward2r: price + 2 * risk };
        return { invalid: price + risk, reward2r: price - 2 * risk };
    }

    function inBand(value, band) {
        return value >= band[0] && value <= band[1];
    }

    function tagged(side, bar, emaValue) {
        if (emaValue == null) return false;
        if (side === "LONG") {
            return bar.low <= emaValue * (1 + EMA_TAG) && bar.close > emaValue && bar.close > bar.open;
        }
        return bar.high >= emaValue * (1 - EMA_TAG) && bar.close < emaValue && bar.close < bar.open;
    }

    function keepFresh(raw, outside) {
        let armed = true;
        const kept = [];
        for (let i = 0; i < raw.length; i++) {
            if (outside[i]) armed = true;
            if (raw[i] && armed) {
                kept.push(true);
                armed = false;
            } else {
                kept.push(false);
            }
        }
        return kept;
    }

    function higherIndex(higher, entryOpen, entrySeconds, higherSeconds) {
        const entryClose = entryOpen + entrySeconds;
        let idx = -1;
        for (let j = 0; j < higher.length; j++) {
            if (higher[j].time + higherSeconds <= entryClose) idx = j;
            else break;
        }
        return idx;
    }

    function arrows(entry, higher, entrySeconds, higherSeconds, same) {
        if (!entry || entry.length < EMA_FAST || !higher || !higher.length) return [];
        const entryEma = ema(entry.map(function (bar) { return bar.close; }), EMA_FAST);
        const entryRsi = rsi(entry.map(function (bar) { return bar.close; }), RSI_PERIOD);
        const higherFast = ema(higher.map(function (bar) { return bar.close; }), EMA_FAST);
        const higherSlow = ema(higher.map(function (bar) { return bar.close; }), EMA_SLOW);
        const higherAdx = adx(higher, ADX_PERIOD);
        const raw = [];
        const outside = [];
        const sides = [];
        for (let i = 0; i < entry.length; i++) {
            const bar = entry[i];
            const j = same ? i : higherIndex(higher, bar.time, entrySeconds, higherSeconds);
            let side = "RANGE";
            let isRaw = false;
            let left = true;
            if (
                j >= EMA_SLOW
                && entryRsi[i] != null
                && entryEma[i] != null
                && higherAdx[j] != null
                && higherFast[j] != null
                && higherSlow[j] != null
                && higherAdx[j] > ADX_MIN
            ) {
                side = direction(higherFast[j], higherSlow[j]);
                if (side !== "RANGE") {
                    const band = side === "LONG" ? RSI_LONG : RSI_SHORT;
                    left = entryRsi[i] < band[0] || entryRsi[i] > band[1];
                    isRaw = !left && tagged(side, bar, entryEma[i]);
                }
            }
            raw.push(isRaw);
            outside.push(left);
            sides.push(side);
        }
        return keepFresh(raw, outside).map(function (keep, i) {
            return keep ? { time: entry[i].time, side: sides[i] } : null;
        }).filter(Boolean);
    }

    function swingLowIndexes(candles, wing) {
        const span = wing == null ? SUPPORT_WING : wing;
        const found = [];
        for (let i = span; i < candles.length - span; i++) {
            const low = candles[i].low;
            let left = Infinity;
            let right = Infinity;
            for (let j = i - span; j < i; j++) if (candles[j].low < left) left = candles[j].low;
            for (let j = i + 1; j <= i + span; j++) if (candles[j].low < right) right = candles[j].low;
            if (low < left && low <= right) found.push(i);
        }
        return found;
    }

    function supportMarks(candles) {
        if (candles.length < SUPPORT_WING * 2 + RSI_PERIOD + 2) return [];
        const swings = swingLowIndexes(candles);
        const rsiValues = rsi(candles.map(function (bar) { return bar.close; }), RSI_PERIOD);
        const atrValues = atr(candles, ATR_PERIOD);
        const marks = [];
        let entryPrice = null;
        let entryAtr = null;
        let heldLow = null;
        const signaled = [];
        for (let i = 0; i < candles.length; i++) {
            const bar = candles[i];
            if (entryPrice != null && entryAtr != null && heldLow != null) {
                if (bar.close < heldLow || bar.high >= entryPrice + entryAtr) {
                    entryPrice = null;
                    entryAtr = null;
                    heldLow = null;
                } else {
                    continue;
                }
            }
            const confirmed = swings.filter(function (index) { return index <= i - SUPPORT_WING; });
            if (confirmed.length < 2 || rsiValues[i] == null || atrValues[i] == null) continue;
            const older = confirmed[confirmed.length - 2];
            const newer = confirmed[confirmed.length - 1];
            const olderLow = candles[older].low;
            const newerLow = candles[newer].low;
            if (newerLow < olderLow * (1 + SUPPORT_NEAR)) continue;
            const near = newerLow ? Math.abs(bar.low - newerLow) / newerLow <= SUPPORT_NEAR : false;
            if (!near) continue;
            if (bar.close <= bar.open) continue;
            if (bar.close < (bar.high + bar.low) / 2) continue;
            const rsiNow = rsiValues[i];
            const rsiPrev = rsiValues[i - 1];
            const rsiOk = (rsiNow >= 30 && rsiNow <= 50) || (rsiPrev != null && rsiPrev < 35 && rsiNow > rsiPrev);
            if (!rsiOk) continue;
            const barAtr = atrValues[i];
            const swingLow = newerLow;
            if (bar.close <= swingLow) continue;
            const same = signaled.some(function (prior) { return prior && Math.abs(swingLow - prior) / prior <= SUPPORT_NEAR; });
            if (same) continue;
            marks.push({ time: bar.time, low: swingLow, atr: barAtr });
            signaled.push(swingLow);
            entryPrice = bar.close;
            entryAtr = barAtr;
            heldLow = swingLow;
        }
        return marks;
    }

    function decide(snap) {
        const lean = direction(snap.h4EmaFast, snap.h4EmaSlow);
        const trend = regime(snap.h4Close, snap.h4EmaFast, snap.h4EmaSlow, snap.h4Adx);
        const base = {
            regime: trend,
            price: snap.price,
            candleTime: snap.candleTime,
            h4EmaFast: snap.h4EmaFast,
            h4EmaSlow: snap.h4EmaSlow,
            h1EmaFast: snap.h1EmaFast,
            h1Rsi: snap.h1Rsi,
            h1Atr: snap.h1Atr,
            h4Adx: snap.h4Adx,
            invalid: null,
            reward2r: null,
        };
        if (
            snap.supportLong
            && snap.supportLow != null
            && snap.m15Atr != null
            && snap.m15Close != null
            && snap.m15Time != null
            && snap.h4Adx != null
            && snap.h4Adx <= ADX_MIN
        ) {
            const stop = snap.supportLow - SUPPORT_PAD_ATR * snap.m15Atr;
            const risk = snap.m15Close - stop;
            if (risk > 0) {
                return Object.assign({}, base, {
                    call: "LONG",
                    price: snap.m15Close,
                    candleTime: snap.m15Time,
                    invalid: stop,
                    reward2r: snap.m15Close + 2 * risk,
                    why: "This is a 15-minute support bounce, not a 4-hour trend long. The last two 15m swing lows are rising and this bar closed up off the higher one. Stop is just beyond that low. Size it so that distance is 1% of the account.",
                });
            }
        }
        if (snap.h4Adx == null || snap.h4Adx <= ADX_MIN) {
            const leanWord = lean === "LONG" ? "up" : lean === "SHORT" ? "down" : "either way";
            return Object.assign({}, base, {
                call: "STAND ASIDE",
                why: "The bigger picture is too flat to trade. It still leans " + leanWord + ", so stand aside.",
            });
        }
        if (trend === "RANGE") {
            return Object.assign({}, base, {
                call: "STAND ASIDE",
                why: "The bigger picture has no clear up or down. Stand aside.",
            });
        }
        const bar = { open: snap.h1Open, high: snap.h1High, low: snap.h1Low, close: snap.h1Close };
        const armed = snap.pullbackArmed !== false;
        if (trend === "LONG") {
            const band = inBand(snap.h1Rsi, RSI_LONG);
            const hit = tagged("LONG", bar, snap.h1EmaFast);
            if (band && hit && armed) {
                return Object.assign({}, base, levels("LONG", snap.price, snap.h1Atr), {
                    call: "LONG",
                    why: "The bigger trend is up. Price dipped to the hourly average, then this hour closed back above it. Put the stop a short distance under the price, and risk only 1% of the account.",
                });
            }
            let why;
            if (!band) why = "The bigger trend is up. Price is too stretched to buy yet. RSI is " + snap.h1Rsi.toFixed(1) + ". Wait for a dip.";
            else if (!hit) why = "The bigger trend is up. This hour closed at " + money(snap.price) + ". Wait until price dips to the hourly average (" + money(snap.h1EmaFast) + ") and then closes back above it.";
            else why = "The bigger trend is up. This dip was already used. Wait for a new dip before the next long.";
            return Object.assign({}, base, { call: "WAIT", why: why });
        }
        const band = inBand(snap.h1Rsi, RSI_SHORT);
        const hit = tagged("SHORT", bar, snap.h1EmaFast);
        if (band && hit && armed) {
            return Object.assign({}, base, levels("SHORT", snap.price, snap.h1Atr), {
                call: "SHORT",
                why: "The bigger trend is down. Price bounced to the hourly average, then this hour closed back under it. Put the stop a short distance above the price, and risk only 1% of the account.",
            });
        }
        let why;
        if (!band) why = "The bigger trend is down. Price is too stretched to sell yet. RSI is " + snap.h1Rsi.toFixed(1) + ". Wait for a bounce.";
        else if (!hit) why = "The bigger trend is down. This hour closed at " + money(snap.price) + ". Wait until price bounces up to the hourly average (" + money(snap.h1EmaFast) + ") and then closes back down.";
        else why = "The bigger trend is down. This bounce was already used. Wait for a new bounce before the next short.";
        return Object.assign({}, base, { call: "WAIT", why: why });
    }

    function indicators(candles) {
        const closes = candles.map(function (c) { return c.close; });
        return {
            emaFast: ema(closes, EMA_FAST),
            emaSlow: ema(closes, EMA_SLOW),
            rsi: rsi(closes, RSI_PERIOD),
            atr: atr(candles, ATR_PERIOD),
            adx: adx(candles, ADX_PERIOD),
        };
    }

    function h4IndexFor(h4, hourOpen) {
        const hourClose = hourOpen + 3600;
        let idx = -1;
        for (let j = 0; j < h4.length; j++) {
            if (h4[j].time + 14400 <= hourClose) idx = j;
            else break;
        }
        return idx;
    }

    function snapshotAt(h1, h4, i, h1x, h4x, j) {
        const bar = h1[i];
        const window = h1.slice(Math.max(0, i - 2), i + 1);
        return {
            price: bar.close,
            candleTime: bar.time,
            h4Close: h4[j].close,
            h4EmaFast: h4x.emaFast[j],
            h4EmaSlow: h4x.emaSlow[j],
            h1Open: bar.open,
            h1Close: bar.close,
            h1EmaFast: h1x.emaFast[i],
            h1Rsi: h1x.rsi[i],
            h1RsiPrev: h1x.rsi[i - 1],
            h1Atr: h1x.atr[i],
            h1Low: bar.low,
            h1High: bar.high,
            h4Adx: h4x.adx[j],
            recentLows: window.map(function (c) { return c.low; }),
            recentHighs: window.map(function (c) { return c.high; }),
        };
    }

    function usable(snap) {
        return [snap.h4EmaFast, snap.h4EmaSlow, snap.h1EmaFast, snap.h1Rsi, snap.h1RsiPrev, snap.h1Atr, snap.h4Adx]
            .every(function (v) { return v != null; });
    }

    function splitLive(rows) {
        if (rows.length < 2) return { closed: rows.slice(), live: null };
        return { closed: rows.slice(0, -1), live: rows[rows.length - 1] };
    }

    function evaluate(h1Closed, h4Closed, m15Closed) {
        if (h1Closed.length < EMA_SLOW + RSI_PERIOD || h4Closed.length < EMA_SLOW + 2) {
            throw new Error("not enough closed candles");
        }
        const h1x = indicators(h1Closed);
        const h4x = indicators(h4Closed);
        const i = h1Closed.length - 1;
        const j = h4Closed.length - 1;
        const snap = snapshotAt(h1Closed, h4Closed, i, h1x, h4x, j);
        if (!usable(snap)) throw new Error("indicators are not warmed up");
        const marks = arrows(h1Closed, h4Closed, 3600, 14400, false);
        const printed = marks.length && marks[marks.length - 1].time === h1Closed[i].time;
        const side = direction(snap.h4EmaFast, snap.h4EmaSlow);
        let raw = false;
        if (side !== "RANGE" && snap.h4Adx > ADX_MIN) {
            const band = side === "LONG" ? RSI_LONG : RSI_SHORT;
            raw = inBand(snap.h1Rsi, band) && tagged(side, h1Closed[i], snap.h1EmaFast);
        }
        snap.pullbackArmed = !raw || printed;
        snap.supportLong = false;
        if (m15Closed && m15Closed.length) {
            const bounces = supportMarks(m15Closed);
            const last = m15Closed[m15Closed.length - 1];
            if (bounces.length && bounces[bounces.length - 1].time === last.time && snap.h4Adx <= ADX_MIN) {
                snap.supportLong = true;
                snap.supportLow = bounces[bounces.length - 1].low;
                snap.m15Atr = bounces[bounces.length - 1].atr;
                snap.m15Close = last.close;
                snap.m15Time = last.time;
            }
        }
        return decide(snap);
    }

    function markerShape(side) {
        return {
            time: 0,
            position: side === "LONG" ? "belowBar" : "aboveBar",
            color: side === "LONG" ? "#00ff88" : "#ff3366",
            shape: side === "LONG" ? "arrowUp" : "arrowDown",
            size: 2,
        };
    }

    function markers(entry, higher, entrySeconds, higherSeconds, same) {
        return arrows(entry, higher, entrySeconds, higherSeconds, same).map(function (mark) {
            const shape = markerShape(mark.side);
            shape.time = mark.time;
            return shape;
        });
    }

    function rowsToCandles(rows) {
        return rows.map(function (row) {
            return {
                time: Number(row[0]),
                open: Number(row[1]),
                high: Number(row[2]),
                low: Number(row[3]),
                close: Number(row[4]),
                volume: Number(row[6]),
            };
        });
    }

    function explainFetchError(error) {
        const message = (error && error.message) || "The desk could not read Kraken.";
        if (message === "Failed to fetch" || /too many requests/i.test(message) || /NetworkError/i.test(message)) {
            return "Kraken is busy. The chart will try again.";
        }
        return message;
    }

    function nextDelay(failures) {
        if (!failures) return 60000;
        return Math.min(120000, 10000 * Math.pow(2, Math.min(failures, 4) - 1));
    }

    function pause(ms) {
        return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }

    async function fetchOhlc(interval) {
        const response = await fetch("https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=" + interval, { cache: "no-store" });
        if (!response.ok) throw new Error("Kraken OHLC " + response.status);
        const payload = await response.json();
        if (payload.error && payload.error.length) throw new Error(payload.error.join(", "));
        const pair = Object.keys(payload.result).find(function (key) { return key !== "last"; });
        return rowsToCandles(payload.result[pair]);
    }

    async function fetchTrades() {
        const response = await fetch("https://api.kraken.com/0/public/Trades?pair=XBTUSD", { cache: "no-store" });
        if (!response.ok) throw new Error("Kraken trades " + response.status);
        const payload = await response.json();
        if (payload.error && payload.error.length) throw new Error(payload.error.join(", "));
        const pair = Object.keys(payload.result).find(function (key) { return key !== "last"; });
        return payload.result[pair] || [];
    }

    async function fetchTicker() {
        const response = await fetch("https://api.kraken.com/0/public/Ticker?pair=XBTUSD");
        if (!response.ok) throw new Error("Kraken ticker " + response.status);
        const payload = await response.json();
        if (payload.error && payload.error.length) throw new Error(payload.error.join(", "));
        const pair = Object.keys(payload.result)[0];
        return Number(payload.result[pair].c[0]);
    }

    function money(value) {
        return "$" + value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function when(epoch, withSeconds) {
        const options = {
            timeZone: TZ,
            weekday: "short",
            hour: "numeric",
            minute: "2-digit",
            timeZoneName: "short",
        };
        if (withSeconds) options.second = "2-digit";
        return new Intl.DateTimeFormat("en-US", options).format(new Date(epoch * 1000));
    }

    function emptyBook() {
        return { closed: [], live: null, seen: Object.create(null), tape: [] };
    }

    function tradeStamp(time) {
        const n = Number(time);
        if (!Number.isFinite(n)) return null;
        return n > 1e12 ? n / 1000 : n;
    }

    function tradeSecond(time) {
        const stamp = tradeStamp(time);
        return stamp == null ? null : Math.floor(stamp);
    }

    function parseTrade(raw) {
        if (!raw) return null;
        if (Array.isArray(raw)) {
            const stamp = tradeStamp(raw[2]);
            const price = Number(raw[0]);
            if (stamp == null || !Number.isFinite(price)) return null;
            return { id: raw[6], price: price, qty: Number(raw[1]) || 0, time: stamp };
        }
        if (raw.timestamp == null && raw.time != null && raw.price != null) {
            const stamp = tradeStamp(raw.time);
            const price = Number(raw.price);
            if (stamp == null || !Number.isFinite(price)) return null;
            return { id: raw.id, price: price, qty: Number(raw.qty != null ? raw.qty : raw.volume) || 0, time: stamp };
        }
        const stamp = Date.parse(raw.timestamp) / 1000;
        const price = Number(raw.price);
        if (!Number.isFinite(stamp) || !Number.isFinite(price)) return null;
        return {
            id: raw.trade_id != null ? raw.trade_id : raw.id,
            price: price,
            qty: Number(raw.qty != null ? raw.qty : raw.volume) || 0,
            time: stamp,
        };
    }

    function byTradeTime(a, b) {
        if (a.time !== b.time) return a.time - b.time;
        const left = String(a.id);
        const right = String(b.id);
        if (left < right) return -1;
        if (left > right) return 1;
        return 0;
    }

    function rememberTrade(book, id) {
        if (id == null || id === "") return false;
        const key = String(id);
        if (Object.prototype.hasOwnProperty.call(book.seen, key)) return true;
        book.seen[key] = true;
        return false;
    }

    function candleFromPrint(second, price, qty, stamp) {
        return { time: second, open: price, high: price, low: price, close: price, volume: qty, lastStamp: stamp };
    }

    function paintPrint(bar, price, qty, stamp) {
        if (price > bar.high) bar.high = price;
        if (price < bar.low) bar.low = price;
        bar.volume += qty;
        if (stamp >= bar.lastStamp) {
            bar.close = price;
            bar.lastStamp = stamp;
        }
    }

    function trimClosed(book) {
        if (book.closed.length > SECOND_KEEP) book.closed.splice(0, book.closed.length - SECOND_KEEP);
    }

    function trimTape(book) {
        if (!book.tape || book.tape.length <= TAPE_KEEP) return;
        const drop = book.tape.splice(0, book.tape.length - TAPE_KEEP);
        for (let i = 0; i < drop.length; i++) {
            if (drop[i].id == null || drop[i].id === "") continue;
            delete book.seen[String(drop[i].id)];
        }
    }

    function applyTrade(book, raw) {
        const trade = raw && raw.price != null && raw.time != null && !Array.isArray(raw) && raw.timestamp == null
            ? raw
            : parseTrade(raw);
        if (!trade) return "skip";
        if (rememberTrade(book, trade.id)) return "dup";
        const second = tradeSecond(trade.time);
        if (second == null) return "skip";
        if (!book.live) {
            book.live = candleFromPrint(second, trade.price, trade.qty, trade.time);
            return "new";
        }
        if (second === book.live.time) {
            paintPrint(book.live, trade.price, trade.qty, trade.time);
            return "update";
        }
        if (second > book.live.time) {
            book.closed.push(book.live);
            trimClosed(book);
            book.live = candleFromPrint(second, trade.price, trade.qty, trade.time);
            return "new";
        }
        for (let i = book.closed.length - 1; i >= 0; i--) {
            if (book.closed[i].time === second) {
                paintPrint(book.closed[i], trade.price, trade.qty, trade.time);
                return "patch";
            }
            if (book.closed[i].time < second) break;
        }
        return "old";
    }

    function foldTrades(rows) {
        const book = emptyBook();
        const trades = [];
        for (let i = 0; i < (rows || []).length; i++) {
            const trade = parseTrade(rows[i]);
            if (trade) trades.push(trade);
        }
        trades.sort(byTradeTime);
        for (let i = 0; i < trades.length; i++) applyTrade(book, trades[i]);
        return book;
    }

    function replaceBook(book, next) {
        book.closed = next.closed;
        book.live = next.live;
        book.seen = next.seen;
    }

    function takeTrades(book, rows) {
        const incoming = [];
        for (let i = 0; i < (rows || []).length; i++) {
            const trade = parseTrade(rows[i]);
            if (!trade) continue;
            const key = trade.id == null || trade.id === "" ? "" : String(trade.id);
            if (key && Object.prototype.hasOwnProperty.call(book.seen, key)) continue;
            incoming.push(trade);
        }
        if (!incoming.length) return "dup";
        incoming.sort(byTradeTime);
        if (!book.tape) book.tape = [];
        for (let i = 0; i < incoming.length; i++) book.tape.push(incoming[i]);
        trimTape(book);
        const first = book.closed.length ? book.closed[0].time : (book.live ? book.live.time : null);
        if (first != null && tradeSecond(incoming[0].time) < first) {
            replaceBook(book, foldTrades(book.tape));
            return "rebuild";
        }
        const wasEmpty = !book.live && book.closed.length === 0;
        let mode = null;
        let opened = 0;
        for (let i = 0; i < incoming.length; i++) {
            const result = applyTrade(book, incoming[i]);
            if (result === "old" || result === "patch") {
                replaceBook(book, foldTrades(book.tape));
                return "rebuild";
            }
            if (result === "new") {
                opened += 1;
                mode = "new";
            } else if (result === "update" && mode !== "new") {
                mode = "update";
            }
        }
        if (wasEmpty || opened > 1) return "rebuild";
        return mode || "dup";
    }

    function dayLineAutoscale() {
        return null;
    }

    function bannerItems(call, extras) {
        const live = extras || {};
        const supportBounce = call.why.indexOf("15-minute support bounce") !== -1;
        const items = [
            { kind: "call", text: call.call, tone: call.call.toLowerCase().replace(/\s+/g, "-") },
            { kind: "why", text: call.why },
            { kind: "fact", label: "Live", text: live.liveText || "…" },
            { kind: "fact", label: supportBounce ? "15m close" : "Closed hour", text: money(call.price) },
            { kind: "fact", label: supportBounce ? "Bar" : "Hour", text: when(call.candleTime) },
            { kind: "fact", label: "4h trend", text: call.regime, tone: call.regime },
            { kind: "fact", label: "4h EMA21", text: money(call.h4EmaFast) },
            { kind: "fact", label: "4h EMA55", text: money(call.h4EmaSlow) },
            { kind: "fact", label: "1h EMA21", text: money(call.h1EmaFast) },
            { kind: "fact", label: "21-day", text: live.dayFast || "…", line: "day21" },
            { kind: "fact", label: "200-day", text: live.daySlow || "…", line: "day200" },
            { kind: "fact", label: "4h ADX", text: call.h4Adx == null ? "…" : call.h4Adx.toFixed(1) },
            { kind: "fact", label: "1h RSI", text: call.h1Rsi.toFixed(1) },
            { kind: "fact", label: "1h ATR", text: money(call.h1Atr) },
        ];
        if (call.invalid != null) {
            items.push({ kind: "fact", label: "Invalid", text: money(call.invalid) });
            items.push({ kind: "fact", label: "2R sketch", text: money(call.reward2r) });
        }
        const note = supportBounce
            ? "The arrow is a 15-minute support bounce. The 4-hour trend is still aside. Nothing on this page sends an order."
            : "Arrows mark a pullback on these candles. The call stays the 1-hour read. Nothing on this page sends an order.";
        items.push({
            kind: "why",
            text: live.tape ? "Kraken spot BTC/USD, not the perpetual. " + note : note,
        });
        return items;
    }

    function mount(document) {
        const chartEl = document.getElementById("chart");
        if (!chartEl || typeof LightweightCharts === "undefined") return;
        const tickerEl = document.getElementById("ticker");
        const tickerLiveEl = document.getElementById("ticker-live");
        const statusEl = document.getElementById("status");
        const chart = LightweightCharts.createChart(chartEl, {
            autoSize: true,
            layout: {
                background: { color: "#0a0a0a" },
                textColor: "#9a9a9a",
                fontFamily: "JetBrains Mono, ui-monospace, monospace",
            },
            grid: {
                vertLines: { color: "#1c1c1c" },
                horzLines: { color: "#1c1c1c" },
            },
            rightPriceScale: { borderColor: "#2a2a2a", scaleMargins: { top: 0.12, bottom: 0.08 } },
            timeScale: { borderColor: "#2a2a2a", timeVisible: true, secondsVisible: false },
            localization: {
                timeFormatter: function (timestamp) { return when(timestamp); },
            },
            crosshair: {
                vertLine: { color: "#3a3a3a" },
                horzLine: { color: "#3a3a3a" },
            },
        });
        const series = chart.addCandlestickSeries({
            upColor: "#00ff88",
            downColor: "#ff3366",
            borderUpColor: "#00ff88",
            borderDownColor: "#ff3366",
            wickUpColor: "#00ff88",
            wickDownColor: "#ff3366",
        });
        const emaLine = chart.addLineSeries({
            color: "#f5c542",
            lineWidth: 2,
            priceLineVisible: false,
            lastValueVisible: false,
        });
        const dayFastLine = chart.addLineSeries({
            color: "#5eb1ff",
            lineWidth: 2,
            priceLineVisible: false,
            lastValueVisible: false,
            autoscaleInfoProvider: dayLineAutoscale,
        });
        const daySlowLine = chart.addLineSeries({
            color: "#f4f4f4",
            lineWidth: 2,
            priceLineVisible: false,
            lastValueVisible: false,
            autoscaleInfoProvider: dayLineAutoscale,
        });

        const cache = {};
        const requested = new URLSearchParams(window.location.search).get("frame");
        const view = {
            frame: FRAMES[requested] ? requested : "1h",
            call: null,
            follow: true,
            applying: false,
            painted: "",
            socket: null,
            reconnect: 0,
        };
        let warmed = false;

        const frameBox = document.getElementById("frames");
        function paintFrames() {
            if (!frameBox) return;
            frameBox.querySelectorAll("button").forEach(function (button) {
                button.setAttribute("aria-pressed", button.dataset.frame === view.frame ? "true" : "false");
            });
        }
        if (frameBox) {
            frameBox.addEventListener("click", function (event) {
                const button = event.target.closest("button");
                if (!button || !FRAMES[button.dataset.frame]) return;
                view.frame = button.dataset.frame;
                view.follow = true;
                view.painted = "";
                paintFrames();
                fitTimeAxis();
                if (FRAMES[view.frame].stream) ensureTrades();
                const chosen = FRAMES[view.frame];
                const age = bookAge(chosen.interval);
                if (cache[chosen.interval]) {
                    recompute();
                    drawCandles();
                    paintStatus();
                }
                failures = 0;
                scheduleCandles(chosen.stream || age > 20000 ? 0 : Math.max(1000, 20000 - age));
            });
        }
        paintFrames();
        fitTimeAxis();

        function renderTicker(items) {
            if (!tickerEl) return;
            tickerEl.replaceChildren();
            for (let copy = 0; copy < 2; copy++) {
                const seq = document.createElement("div");
                seq.className = "ticker-seq";
                if (copy === 1) seq.setAttribute("aria-hidden", "true");
                items.forEach(function (item) {
                    const span = document.createElement("span");
                    span.className = "ticker-item " + item.kind;
                    if (item.label) {
                        const label = document.createElement("span");
                        label.className = "k";
                        label.textContent = item.label;
                        span.append(label);
                    }
                    const value = document.createElement("span");
                    value.textContent = item.text;
                    if (item.tone) value.dataset.tone = item.tone;
                    if (item.line) value.dataset.line = item.line;
                    if (item.label === "Live") value.dataset.live = "price";
                    span.append(value);
                    seq.append(span);
                });
                tickerEl.append(seq);
            }
            if (tickerLiveEl) {
                const callItem = items.filter(function (item) { return item.kind === "call"; })[0];
                const priceItem = items.filter(function (item) { return item.label === "Live"; })[0];
                const parts = [];
                if (callItem) parts.push(callItem.text);
                if (priceItem) parts.push(priceItem.label + " " + priceItem.text);
                tickerLiveEl.textContent = parts.join(". ");
            }
        }

        function setLivePrice(price) {
            if (price == null || !Number.isFinite(price)) return;
            view.livePrice = price;
            if (!tickerEl) return;
            const text = money(price);
            tickerEl.querySelectorAll("[data-live]").forEach(function (node) {
                node.textContent = text;
            });
            if (tickerLiveEl && view.call) tickerLiveEl.textContent = view.call.call + ". Live " + text;
        }

        function paint(call) {
            view.call = call;
            const tape = !!FRAMES[view.frame].stream;
            const signature = [call.call, call.why, call.price, call.invalid, tape, view.dayFast, view.daySlow].join("|");
            if (signature === view.painted) {
                setLivePrice(view.livePrice);
                return;
            }
            view.painted = signature;
            renderTicker(bannerItems(call, {
                liveText: view.livePrice == null ? "…" : money(view.livePrice),
                dayFast: view.dayFast == null ? "…" : money(view.dayFast),
                daySlow: view.daySlow == null ? "…" : money(view.daySlow),
                tape: tape,
            }));
        }

        function fitTimeAxis() {
            const stream = !!FRAMES[view.frame].stream;
            chart.applyOptions({
                timeScale: { timeVisible: true, secondsVisible: stream },
                localization: {
                    timeFormatter: function (timestamp) { return when(timestamp, stream); },
                },
            });
        }

        function activeBook() {
            return cache[FRAMES[view.frame].interval] || null;
        }

        function barsForChart() {
            const book = activeBook();
            if (!book) return [];
            const closed = book.closed || [];
            const bars = book.live ? closed.concat([Object.assign({}, book.live)]) : closed.map(function (bar) {
                return Object.assign({}, bar);
            });
            const frame = FRAMES[view.frame];
            if (!frame.stream && view.livePrice != null && book.live && bars.length) {
                const last = bars[bars.length - 1];
                last.high = Math.max(last.high, view.livePrice);
                last.low = Math.min(last.low, view.livePrice);
                last.close = view.livePrice;
            }
            return bars.map(function (bar) {
                return { time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close };
            });
        }

        function recompute() {
            const hour = cache[60];
            const four = cache[240];
            if (hour && four && hour.closed.length && four.closed.length) {
                try {
                    const fifteen = cache[15];
                    view.call = evaluate(hour.closed, four.closed, fifteen && fifteen.closed);
                } catch (error) {
                    view.call = view.call;
                }
            }
            const frame = FRAMES[view.frame];
            const book = cache[frame.interval];
            const higherBook = frame.higher == null ? null : cache[frame.higher];
            if (frame.stream || !book || !higherBook) {
                view.marks = [];
                return;
            }
            const same = frame.interval === frame.higher;
            view.marks = markers(book.closed, same ? book.closed : higherBook.closed, frame.seconds, frame.higherSeconds, same);
            if (frame.interval === 15) {
                supportMarks(book.closed).forEach(function (mark) {
                    const shape = markerShape("LONG");
                    shape.time = mark.time;
                    view.marks.push(shape);
                });
            }
        }

        function drawCandles() {
            const bars = barsForChart();
            if (!bars.length) return;
            const book = activeBook();
            view.applying = true;
            try {
            series.setData(bars);
            const fast = ema((book.closed || []).map(function (c) { return c.close; }), EMA_FAST);
            emaLine.setData((book.closed || []).map(function (c, i) {
                return fast[i] == null ? null : { time: c.time, value: fast[i] };
            }).filter(Boolean));
            const extendTo = bars[bars.length - 1].time;
            const fromTime = bars[0].time;
            const days = (cache[1440] && cache[1440].closed) || [];
            const span = FRAMES[view.frame].bars;
            const visible = bars.slice(-span);
            let low = visible[0].low;
            let high = visible[0].high;
            visible.forEach(function (bar) {
                if (bar.low < low) low = bar.low;
                if (bar.high > high) high = bar.high;
            });
            const pad = (high - low) * 0.08;
            const nearPrice = function (point) { return point.value >= low - pad && point.value <= high + pad; };
            const dayFast = dailyLine(days, DAY_FAST, extendTo, fromTime).filter(nearPrice);
            const daySlow = dailyLine(days, DAY_SLOW, extendTo, fromTime).filter(nearPrice);
            dayFastLine.setData(dayFast);
            daySlowLine.setData(daySlow);
            view.dayFast = dayFast.length ? dayFast[dayFast.length - 1].value : null;
            view.daySlow = daySlow.length ? daySlow[daySlow.length - 1].value : null;
            const onChart = {};
            (book.closed || []).forEach(function (bar) { onChart[bar.time] = true; });
            series.setMarkers((view.marks || []).filter(function (mark) { return onChart[mark.time]; }));
            if (view.follow) {
                const span = FRAMES[view.frame].bars;
                chart.timeScale().setVisibleLogicalRange({
                    from: Math.max(0, bars.length - span),
                    to: bars.length + 2,
                });
            }
            } finally {
                view.applying = false;
            }
            if (view.call) paint(view.call);
        }

        chart.timeScale().subscribeVisibleLogicalRangeChange(function (range) {
            if (view.applying || !range) return;
            const count = barsForChart().length;
            view.follow = range.to >= count - 1;
        });

        function drawLive() {
            const bars = barsForChart();
            if (!bars.length) return;
            series.update(bars[bars.length - 1]);
            if (view.call) paint(view.call);
        }

        async function loadInterval(interval) {
            const split = splitLive(await fetchOhlc(interval));
            cache[interval] = { closed: split.closed, live: split.live, fetchedAt: Date.now() };
        }

        function chartCandle(bar) {
            return { time: bar.time, open: bar.open, high: bar.high, low: bar.low, close: bar.close };
        }

        function onTape(rows) {
            if (!cache["1s"]) cache["1s"] = emptyBook();
            const mode = takeTrades(cache["1s"], rows);
            const live = cache["1s"].live;
            if (live) view.livePrice = live.close;
            if (view.frame !== "1s" || !live || mode === "dup" || mode === "skip") return mode;
            paintStatus();
            if (mode === "update") {
                try {
                    series.update(chartCandle(live));
                } catch (error) {
                    drawCandles();
                    return mode;
                }
                setLivePrice(live.close);
                return mode;
            }
            drawCandles();
            return mode;
        }

        function ensureTrades() {
            if (view.socket && (view.socket.readyState === 0 || view.socket.readyState === 1)) return;
            if (typeof WebSocket !== "function") return;
            const socket = new WebSocket("wss://ws.kraken.com/v2");
            view.socket = socket;
            const beat = setInterval(function () {
                if (socket.readyState === 1) {
                    try {
                        socket.send(JSON.stringify({ method: "ping" }));
                    } catch (error) {
                        // The close handler reconnects.
                    }
                }
            }, 20000);
            socket.onopen = function () {
                if (view.socket !== socket) {
                    clearInterval(beat);
                    socket.close();
                    return;
                }
                socket.send(JSON.stringify({
                    method: "subscribe",
                    params: { channel: "trade", symbol: ["BTC/USD"], snapshot: true },
                }));
            };
            socket.onmessage = function (event) {
                if (view.socket !== socket) return;
                let message;
                try {
                    message = JSON.parse(event.data);
                } catch (error) {
                    return;
                }
                if (!message || message.channel !== "trade" || !Array.isArray(message.data)) return;
                onTape(message.data);
            };
            socket.onclose = function () {
                clearInterval(beat);
                if (view.socket !== socket) return;
                view.socket = null;
                if (view.frame === "1s") paintStatus();
                clearTimeout(view.reconnect);
                view.reconnect = setTimeout(ensureTrades, 1500);
            };
        }

        async function refreshCandles() {
            const frame = FRAMES[view.frame];
            if (frame.stream) {
                ensureTrades();
                if (!view.seeded) {
                    view.seeded = true;
                    try {
                        onTape(await fetchTrades());
                    } catch (error) {
                        view.seeded = false;
                        if (!cache["1s"]) throw error;
                    }
                }
            } else {
                await loadInterval(frame.interval);
                if (cache[frame.interval]) drawCandles();
            }
            if (!warmed) {
                for (let i = 0; i < [15, 60, 240, 1440].length; i++) {
                    const interval = [15, 60, 240, 1440][i];
                    if (cache[interval]) continue;
                    await pause(400);
                    try {
                        await loadInterval(interval);
                    } catch (error) {
                        if (interval !== 1440) throw error;
                    }
                }
                warmed = true;
            } else if (frame.stream) {
                await pause(400);
                try {
                    await loadInterval(60);
                } catch (error) {
                    // The call keeps the last closed hour until Kraken answers.
                }
                await pause(400);
                try {
                    await loadInterval(15);
                } catch (error) {
                    // Keep the last 15-minute book. The banner uses that until the next read.
                }
            } else if (frame.interval !== 15) {
                await pause(400);
                try {
                    await loadInterval(15);
                } catch (error) {
                    // Keep the last 15-minute book. The banner uses that until the next read.
                }
            }
            recompute();
            paintStatus();
            drawCandles();
        }

        function bookAge(interval) {
            const book = cache[interval];
            if (!book || !book.fetchedAt) return Infinity;
            return Date.now() - book.fetchedAt;
        }

        function paintStatus() {
            if (!statusEl) return;
            const frame = FRAMES[view.frame];
            if (frame.stream) {
                const book = cache["1s"];
                const socket = view.socket;
                const closed = !socket || socket.readyState >= 2;
                if (book && book.live && !closed) {
                    statusEl.textContent = "kraken spot";
                    statusEl.dataset.state = "live";
                } else if (book && book.live) {
                    statusEl.textContent = "retry";
                    statusEl.dataset.state = "down";
                } else {
                    statusEl.textContent = "connecting";
                    statusEl.dataset.state = "load";
                }
                statusEl.title = "Kraken spot BTC/USD trades. Not the BYDFI perp.";
                return;
            }
            statusEl.textContent = "live";
            statusEl.dataset.state = "live";
            statusEl.title = "Read Kraken again";
        }

        async function refreshTicker() {
            if (FRAMES[view.frame].stream) return;
            view.livePrice = await fetchTicker();
            if (!activeBook()) return;
            if (view.call && statusEl.dataset.state !== "live") {
                statusEl.textContent = "live";
                statusEl.dataset.state = "live";
            }
            drawLive();
        }

        let busy = false;
        let failures = 0;
        let candleTimer = 0;

        async function tick(kind) {
            if (busy) return;
            busy = true;
            try {
                if (kind === "candles") await refreshCandles();
                else await refreshTicker();
                failures = 0;
            } catch (error) {
                failures += 1;
                const book = activeBook();
                const fresh = book && book.fetchedAt && Date.now() - book.fetchedAt < 120000;
                if (!book) {
                    statusEl.dataset.state = "down";
                    statusEl.textContent = "retry";
                    renderTicker([{ kind: "why", text: explainFetchError(error) }]);
                } else if (FRAMES[view.frame].stream || fresh) {
                    paintStatus();
                } else {
                    statusEl.dataset.state = "down";
                    statusEl.textContent = "retry";
                }
            } finally {
                busy = false;
            }
        }

        function scheduleCandles(delay) {
            clearTimeout(candleTimer);
            candleTimer = setTimeout(function () {
                tick("candles").then(function () {
                    scheduleCandles(nextDelay(failures));
                });
            }, delay);
        }

        statusEl.style.cursor = "pointer";
        statusEl.title = "Read Kraken again";
        statusEl.addEventListener("click", function () {
            failures = 0;
            scheduleCandles(0);
        });

        scheduleCandles(0);
        setInterval(function () {
            if (activeBook()) tick("ticker");
        }, 20000);
    }

    return {
        sma: sma,
        dailyLine: dailyLine,
        ema: ema,
        rsi: rsi,
        atr: atr,
        regime: regime,
        decide: decide,
        evaluate: evaluate,
        frames: FRAMES,
        keepFresh: keepFresh,
        arrows: arrows,
        supportMarks: supportMarks,
        markers: markers,
        splitLive: splitLive,
        adx: adx,
        regime: regime,
        bannerItems: bannerItems,
        dayLineAutoscale: dayLineAutoscale,
        explainFetchError: explainFetchError,
        nextDelay: nextDelay,
        fetchOhlc: fetchOhlc,
        emptyBook: emptyBook,
        parseTrade: parseTrade,
        applyTrade: applyTrade,
        foldTrades: foldTrades,
        takeTrades: takeTrades,
        mount: mount,
    };
});
