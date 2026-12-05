/* Live candles in the same chart the desk uses. The book stays underneath.
   History comes from the sockets this page already keeps. Nothing here sends an order. */
(function () {
    const KEEP = 160;
    const SHOW = 96;

    function when(epoch) {
        return new Intl.DateTimeFormat("en-US", {
            timeZone: "America/New_York",
            weekday: "short",
            hour: "numeric",
            minute: "2-digit",
            timeZoneName: "short",
        }).format(new Date(epoch * 1000));
    }

    function toBar(candle) {
        return {
            time: candle.time,
            open: candle.open,
            high: candle.high,
            low: candle.low,
            close: candle.close,
        };
    }

    function emaLine(bars) {
        if (!bars.length || !window.Desk || typeof Desk.ema !== "function") return [];
        const values = Desk.ema(bars.map(function (candle) { return candle.close; }), 21);
        const out = [];
        for (let i = 0; i < bars.length; i++) {
            if (values[i] == null) continue;
            out.push({ time: bars[i].time, value: values[i] });
        }
        return out;
    }

    function mount() {
        const el = document.getElementById("live-chart");
        if (!el || typeof LightweightCharts === "undefined" || !window.Book) return;
        const statusEl = document.getElementById("status");
        const chart = LightweightCharts.createChart(el, {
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
        const ema = chart.addLineSeries({
            color: "#f5c542",
            lineWidth: 2,
            priceLineVisible: false,
            lastValueVisible: false,
        });

        const held = { 60: [], 240: [] };
        let frame = 60;
        let key = "";
        let fitted = false;

        function paintStatus(state, text) {
            if (!statusEl) return;
            statusEl.dataset.state = state;
            statusEl.textContent = text;
        }

        function draw(bars) {
            if (!bars || !bars.length) return;
            const shown = bars.length > KEEP ? bars.slice(bars.length - KEEP) : bars.slice();
            const last = shown[shown.length - 1];
            const nextKey = shown.length + ":" + shown[0].time + ":" + last.time;
            if (nextKey !== key) {
                series.setData(shown.map(toBar));
                ema.setData(emaLine(shown));
                key = nextKey;
                if (!fitted && shown.length >= 24) {
                    chart.timeScale().setVisibleLogicalRange({
                        from: Math.max(0, shown.length - SHOW),
                        to: shown.length + 2,
                    });
                    fitted = true;
                }
            } else {
                series.update(toBar(last));
                const line = emaLine(shown);
                if (line.length) ema.update(line[line.length - 1]);
            }
            paintStatus("live", "live");
        }

        const frameBox = document.getElementById("frames");
        function paintFrames() {
            if (!frameBox) return;
            frameBox.querySelectorAll("button").forEach(function (button) {
                button.setAttribute("aria-pressed", Number(button.dataset.frame) === frame ? "true" : "false");
            });
        }
        if (frameBox) {
            frameBox.addEventListener("click", function (event) {
                const button = event.target.closest("button");
                if (!button) return;
                const next = Number(button.dataset.frame);
                if (next !== 60 && next !== 240) return;
                frame = next;
                key = "";
                fitted = false;
                paintFrames();
                draw(held[frame]);
            });
        }
        paintFrames();

        Book.onTape(function (interval, candles) {
            if (interval !== 60 && interval !== 240) return;
            held[interval] = candles;
            if (interval === frame) draw(candles);
        });
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
    else mount();
})();
