(function () {
    var form = document.getElementById("register-form");
    var status = document.getElementById("register-status");
    if (!form || !status) return;

    function endpoint() {
        var host = location.hostname;
        if (host === "localhost" || host === "127.0.0.1" || host === "") {
            return "http://127.0.0.1:8787/register";
        }
        return "/api/register";
    }

    function say(text, isError) {
        status.textContent = text;
        status.className = isError ? "is-error" : "";
    }

    form.addEventListener("submit", function (event) {
        event.preventDefault();
        var data = new FormData(form);
        var password = String(data.get("password") || "");
        var confirm = String(data.get("confirm") || "");
        if (password !== confirm) {
            say("Those passwords do not match.", true);
            return;
        }
        var payload = {
            email: String(data.get("email") || ""),
            password: password,
            phone: String(data.get("phone") || ""),
            test_message: data.get("test_message") === "on",
            short_call: data.get("short_call") === "on",
            long_call: data.get("long_call") === "on"
        };
        var button = form.querySelector("button");
        button.disabled = true;
        say("Saving the account.", false);
        fetch(endpoint(), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        }).then(function (resp) {
            return resp.json().then(function (body) {
                return { ok: resp.ok, body: body };
            });
        }).then(function (result) {
            if (!result.ok || !result.body.ok) {
                say(result.body.error || "Registration is not available right now.", true);
                return;
            }
            if (result.body.token) {
                try { localStorage.setItem("sirsote_session", result.body.token); } catch (err) {}
            }
            var next = new URLSearchParams(location.search).get("next") || "";
            var rooms = ["/p/btc-desk/", "/p/liquidity/", "/p/sheets/", "/p/chain/"];
            if (rooms.indexOf(next) !== -1) {
                location.assign(next);
                return;
            }
            form.reset();
            say("Account saved. The desk, the book, the sheets, and the chain are open. Nothing was sent.", false);
        }).catch(function () {
            say("Registration is not available right now.", true);
        }).then(function () {
            button.disabled = false;
        });
    });
})();
