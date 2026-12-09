const assert = require("assert");
const desk = require("./desk");

function snap(overrides) {
    return Object.assign({
        price: 100,
        candleTime: 1700000000,
        h4Close: 110,
        h4EmaFast: 105,
        h4EmaSlow: 100,
        h1Open: 99,
        h1Close: 101,
        h1EmaFast: 100,
        h1Rsi: 50,
        h1RsiPrev: 46,
        h1Atr: 2,
        h1Low: 99.5,
        h1High: 101.5,
        h4Adx: 32,
        pullbackArmed: true,
        recentLows: [99.5, 99.8, 100.2],
        recentHighs: [101, 101.5, 102],
    }, overrides);
}

const long = desk.decide(snap());
assert.strictEqual(long.call, "LONG");
assert.strictEqual(long.invalid, 97);
assert.strictEqual(long.reward2r, 106);

const range = desk.decide(snap({ h4Adx: 18 }));
assert.strictEqual(range.call, "STAND ASIDE");
assert.strictEqual(range.regime, "RANGE");
assert.strictEqual(range.invalid, null);

const stretched = desk.decide(snap({
    h1Open: 110,
    h1Close: 112,
    price: 112,
    h1EmaFast: 100,
    h1Rsi: 72,
    h1RsiPrev: 70,
    recentLows: [109, 110, 111],
}));
assert.strictEqual(stretched.call, "WAIT");
assert.ok(stretched.why.includes("stretched"));

const short = desk.decide(snap({
    price: 100,
    h4Close: 90,
    h4EmaFast: 95,
    h4EmaSlow: 100,
    h1Open: 101,
    h1Close: 99,
    h1EmaFast: 100,
    h1Rsi: 55,
    h1RsiPrev: 58,
    h1Low: 98.5,
    h1High: 101,
    recentLows: [98, 98.5, 99],
    recentHighs: [100.2, 100.5, 101],
}));
assert.strictEqual(short.call, "SHORT");
assert.strictEqual(short.invalid, 103);

const flat = desk.ema(Array(30).fill(40), 10);
assert.strictEqual(flat[flat.length - 1], 40);
assert.strictEqual(desk.regime(110, 105, 100, 30), "LONG");
assert.strictEqual(desk.regime(110, 105, 100, 18), "RANGE");
assert.strictEqual(desk.regime(100.2, 100.1, 100), "RANGE");

const rows = [[1, "1", "2", "0.5", "1.5"], [2, "1.5", "2", "1", "1.8"]];
const split = desk.splitLive(rows.map(function (row) {
    return { time: Number(row[0]), open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]) };
}));
assert.strictEqual(split.closed.length, 1);
assert.strictEqual(split.live.time, 2);

const closes = [1, 2, 3, 4, 5];
const average = desk.sma(closes, 3);
assert.strictEqual(average[1], null);
assert.strictEqual(average[2], 2);
assert.strictEqual(average[4], 4);
assert.strictEqual(desk.sma(Array(200).fill(10), 200)[199], 10);

const days = closes.map(function (close, index) {
    return { time: index * 86400, close: close };
});
const line = desk.dailyLine(days, 3, 500000);
assert.strictEqual(line[0].value, 2);
assert.strictEqual(line[line.length - 1].time, 500000);
assert.strictEqual(line[line.length - 1].value, 4);
const clipped = desk.dailyLine(days, 3, 500000, 3 * 86400 + 3600);
assert.strictEqual(clipped[0].time, 3 * 86400 + 3600);
assert.strictEqual(clipped[0].value, 3);
assert.strictEqual(clipped[1].value, 4);
assert.ok(clipped.every(function (point) { return point.time >= 3 * 86400 + 3600; }));

const items = desk.bannerItems(long, { liveText: "$100.00", dayFast: "$90.00", daySlow: "$80.00" });
assert.strictEqual(items[0].kind, "call");
assert.strictEqual(items[0].text, "LONG");
assert.strictEqual(items[0].tone, "long");
assert.strictEqual(items[1].text, long.why);
assert.strictEqual(items[2].label, "Live");
assert.strictEqual(items[2].text, "$100.00");
assert.ok(items.some(function (item) { return item.label === "4h trend" && item.tone === "LONG"; }));
assert.ok(items.some(function (item) { return item.label === "21-day" && item.line === "day21"; }));
assert.ok(items.some(function (item) { return item.label === "Invalid"; }));

assert.strictEqual(desk.explainFetchError({ message: "Failed to fetch" }), "Kraken is busy. The chart will try again.");
assert.strictEqual(desk.explainFetchError({ message: "EGeneral:Too many requests" }), "Kraken is busy. The chart will try again.");
assert.strictEqual(desk.explainFetchError({ message: "not enough closed candles" }), "not enough closed candles");
assert.strictEqual(desk.dayLineAutoscale(), null);
assert.deepStrictEqual(desk.keepFresh([true, true, false, true], [false, false, true, false]), [true, false, false, true]);
assert.strictEqual(desk.frames["1m"].interval, 1);
assert.strictEqual(desk.frames["1m"].higher, 15);
assert.strictEqual(desk.frames["1m"].seconds, 60);
assert.strictEqual(desk.frames["1m"].bars, 120);
assert.strictEqual(desk.frames["15m"].interval, 15);
assert.strictEqual(desk.frames["1h"].bars, 96);
assert.strictEqual(desk.frames["1D"].bars, 120);
const repeat = desk.decide(snap({ pullbackArmed: false }));
assert.strictEqual(repeat.call, "WAIT");
assert.ok(repeat.why.includes("already used"));
assert.strictEqual(desk.nextDelay(0), 60000);
assert.strictEqual(desk.nextDelay(1), 10000);
assert.strictEqual(desk.nextDelay(3), 40000);
assert.ok(desk.nextDelay(8) <= 120000);

function supportBounce(closeUp, secondSwing) {
    const bars = [];
    let price = 100;
    for (let i = 0; i < 40; i++) {
        const opened = price;
        const closed = price + (i % 2 === 0 ? 0.15 : -0.15);
        bars.push({
            time: i,
            open: opened,
            high: Math.max(opened, closed) + 0.2,
            low: Math.min(opened, closed) - 0.2,
            close: closed,
        });
        price = closed;
    }
    [[40, 98], [41, 96], [42, 94], [43, 92]].forEach(function (pair) {
        const low = pair[1];
        bars.push({ time: pair[0], open: low + 1, high: low + 1.2, low: low, close: low + 0.4 });
    });
    bars.push({ time: 44, open: 91, high: 91.5, low: 90, close: 90.6 });
    [[45, 93], [46, 94], [47, 95], [48, 96]].forEach(function (pair) {
        const low = pair[1];
        bars.push({ time: pair[0], open: low, high: low + 0.8, low: low, close: low + 0.5 });
    });
    [[49, 95], [50, 94.5], [51, 94], [52, 93.5], [53, 93]].forEach(function (pair) {
        const low = pair[1];
        bars.push({ time: pair[0], open: low + 0.4, high: low + 0.6, low: low, close: low + 0.2 });
    });
    const swing = secondSwing == null ? 92 : secondSwing;
    bars.push({ time: 54, open: swing + 0.4, high: swing + 0.8, low: swing, close: swing + 0.3 });
    [[55, 93.2], [56, 93.6], [57, 94.0]].forEach(function (pair) {
        const low = pair[1];
        bars.push({ time: pair[0], open: low, high: low + 0.5, low: low, close: low + 0.3 });
    });
    if (closeUp === false) {
        bars.push({ time: 58, open: 92.3, high: 93.4, low: 92.05, close: 92.1 });
        return bars;
    }
    bars.push({ time: 58, open: 92.3, high: 93.4, low: 92.05, close: 93.1 });
    bars.push({ time: 59, open: 92.4, high: 93.0, low: 92.06, close: 92.9 });
    return bars;
}

const bounce = desk.supportMarks(supportBounce(true));
assert.strictEqual(bounce.length, 1);
assert.strictEqual(bounce[0].time, 58);
assert.strictEqual(bounce[0].low, 92);
assert.strictEqual(desk.supportMarks(supportBounce(false)).length, 0);
assert.strictEqual(desk.supportMarks(supportBounce(true, 89)).length, 0);

const support = desk.decide(snap({
    h4Adx: 18,
    h4Close: 90,
    h4EmaFast: 95,
    h4EmaSlow: 100,
    supportLong: true,
    supportLow: 90,
    m15Atr: 4,
    m15Close: 92,
    m15Time: 1700000900,
}));
assert.strictEqual(support.call, "LONG");
assert.strictEqual(support.regime, "RANGE");
assert.strictEqual(support.invalid, 89);
assert.strictEqual(support.reward2r, 98);
assert.strictEqual(support.price, 92);
assert.ok(support.why.includes("15-minute support bounce"));
assert.ok(support.why.includes("not a 4-hour trend long"));
assert.ok(support.why.includes("1% of the account"));
const supportItems = desk.bannerItems(support, { liveText: "$92.00" });
assert.ok(supportItems.some(function (item) { return item.label === "15m close" && item.text === "$92.00"; }));

assert.strictEqual(desk.frames["1s"].seconds, 1);
assert.strictEqual(desk.frames["1s"].stream, true);
assert.strictEqual(desk.frames["1s"].higher, null);
assert.strictEqual(desk.frames["1s"].interval, "1s");
assert.strictEqual(desk.frames["1s"].bars, 180);
assert.strictEqual(desk.frames["1m"].interval, 1);

const tape = desk.foldTrades([
    ["100", "1", 1700000000.1, "b", "m", "", 1],
    ["110", "1", 1700000000.4, "b", "m", "", 2],
    ["90", "1", 1700000000.8, "s", "m", "", 3],
    ["105", "2", 1700000001.2, "b", "m", "", 4],
]);
assert.strictEqual(tape.closed.length, 1);
assert.strictEqual(tape.closed[0].time, 1700000000);
assert.strictEqual(tape.closed[0].open, 100);
assert.strictEqual(tape.closed[0].high, 110);
assert.strictEqual(tape.closed[0].low, 90);
assert.strictEqual(tape.closed[0].close, 90);
assert.strictEqual(tape.live.time, 1700000001);
assert.strictEqual(tape.live.open, 105);
assert.strictEqual(tape.live.close, 105);
assert.strictEqual(tape.live.volume, 2);

assert.strictEqual(desk.applyTrade(tape, { price: 107, qty: 1, time: 1700000001.5, id: 5 }), "update");
assert.strictEqual(tape.live.high, 107);
assert.strictEqual(tape.live.close, 107);
assert.strictEqual(tape.live.open, 105);
assert.strictEqual(desk.applyTrade(tape, { price: 80, qty: 1, time: 1700000001.1, id: 6 }), "update");
assert.strictEqual(tape.live.close, 107);
assert.strictEqual(tape.live.low, 80);
assert.strictEqual(desk.applyTrade(tape, { price: 1, qty: 1, time: 1700000001.9, id: 6 }), "dup");
assert.strictEqual(tape.live.close, 107);

const spot = desk.foldTrades([{
    symbol: "BTC/USD",
    side: "buy",
    price: 50,
    qty: 0.1,
    ord_type: "market",
    trade_id: 9,
    timestamp: "2023-11-14T22:13:20.000Z",
}]);
assert.strictEqual(spot.live.time, Math.floor(Date.parse("2023-11-14T22:13:20.000Z") / 1000));
assert.strictEqual(spot.live.close, 50);
assert.strictEqual(spot.closed.length, 0);

const liveBook = desk.emptyBook();
assert.strictEqual(desk.takeTrades(liveBook, [
    ["100", "1", 1700000000.1, "b", "m", "", 1],
    ["101", "1", 1700000002.1, "b", "m", "", 2],
]), "rebuild");
assert.strictEqual(liveBook.closed.length, 1);
assert.strictEqual(liveBook.closed[0].close, 100);
assert.strictEqual(liveBook.live.time, 1700000002);
assert.strictEqual(liveBook.live.close, 101);
assert.strictEqual(desk.takeTrades(liveBook, [
    ["103", "1", 1700000002.4, "b", "m", "", 3],
]), "update");
assert.strictEqual(liveBook.live.high, 103);
assert.strictEqual(liveBook.live.close, 103);
assert.strictEqual(liveBook.closed.length, 1);
assert.strictEqual(desk.takeTrades(liveBook, [
    ["104", "1", 1700000003.1, "b", "m", "", 4],
]), "new");
assert.strictEqual(liveBook.live.time, 1700000003);
assert.strictEqual(liveBook.live.open, 104);
assert.strictEqual(liveBook.closed[liveBook.closed.length - 1].close, 103);
assert.strictEqual(desk.takeTrades(liveBook, [
    ["100", "1", 1700000000.2, "b", "m", "", 1],
    ["99", "1", 1699999999.2, "b", "m", "", 8],
]), "rebuild");
assert.strictEqual(liveBook.live.close, 104);
assert.strictEqual(liveBook.closed[0].time, 1699999999);
assert.strictEqual(liveBook.closed[0].close, 99);
assert.strictEqual(desk.takeTrades(liveBook, [
    ["104", "1", 1700000003.1, "b", "m", "", 4],
]), "dup");
assert.strictEqual(liveBook.live.volume, 1);

const taped = desk.bannerItems(long, { liveText: "$100.00", tape: true });
assert.strictEqual(taped[0].text, "LONG");
assert.ok(taped[taped.length - 1].text.includes("Kraken spot"));
assert.ok(taped[taped.length - 1].text.includes("not the perpetual"));
assert.ok(taped[taped.length - 1].text.includes("1-hour read"));
const plain = desk.bannerItems(long, { liveText: "$100.00" });
assert.ok(!plain[plain.length - 1].text.includes("Kraken spot"));

console.log("desk rules ok");
