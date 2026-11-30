(function () {
    var gate = document.getElementById("gate");
    if (!gate) return;

    function endpoint() {
        var host = location.hostname;
        if (host === "localhost" || host === "127.0.0.1" || host === "") {
            return "http://127.0.0.1:8787/session";
        }
        return "/api/session";
    }

    function openTools() {
        document.documentElement.classList.remove("is-gated");
        gate.remove();
        var pending = Array.prototype.slice.call(document.querySelectorAll("script[data-gate]"));
        function next(index) {
            if (index >= pending.length) return;
            var old = pending[index];
            var script = document.createElement("script");
            script.src = old.getAttribute("src");
            script.onload = function () { next(index + 1); };
            script.onerror = function () { next(index + 1); };
            old.parentNode.replaceChild(script, old);
        }
        next(0);
    }

    var token = "";
    try { token = localStorage.getItem("sirsote_session") || ""; } catch (err) { token = ""; }
    if (!token) return;

    fetch(endpoint(), { headers: { Authorization: "Bearer " + token } })
        .then(function (resp) {
            return resp.json().then(function (body) {
                return resp.ok && body.ok;
            });
        })
        .then(function (ok) { if (ok) openTools(); })
        .catch(function () {});
})();
