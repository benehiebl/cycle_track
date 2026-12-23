(function () {
  "use strict";
  var DAY = 86400000, KEY = "cycle-data-v1";
  var $ = function (id) { return document.getElementById(id); };

  // days are integers since 1970-01-01, so there are no time zone or DST issues
  function toDay(y, m, d) { return Math.round(Date.UTC(y, m, d) / DAY); }
  function iso(day) { return new Date(day * DAY).toISOString().slice(0, 10); }
  function pad(x) { return (x < 10 ? "0" : "") + x; }
  function nice(day) { var s = iso(day).split("-"); return s[2] + "." + s[1] + "." + s[0]; }
  function today() { var n = new Date(); return toDay(n.getFullYear(), n.getMonth(), n.getDate()); }

  var state = { period: [], knownUntil: null, firstDay: null };
  try { state = JSON.parse(localStorage.getItem(KEY)) || state; } catch (e) { /* start empty */ }

  var shown = new Date(today() * DAY);
  var year = shown.getUTCFullYear(), month = shown.getUTCMonth();

  var showYear = false;

  function save() {
    localStorage.setItem(KEY, JSON.stringify(state));
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  }

  // the log is complete at least up to the last marked day
  function knownUntil() {
    var all = state.period.slice();
    if (state.knownUntil !== null) all.push(state.knownUntil);
    return all.length ? Math.max.apply(null, all) : null;
  }

  function renderCalendar(result) {
    var cal = $("calendar"), now = today();
    cal.textContent = "";
    $("month").textContent = new Date(Date.UTC(year, month, 1))
      .toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" });
    ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].forEach(function (w) {
      var s = document.createElement("span"); s.textContent = w; cal.appendChild(s);
    });
    var first = toDay(year, month, 1), count = toDay(year, month + 1, 1) - first;
    var offset = (new Date(first * DAY).getUTCDay() + 6) % 7;
    for (var i = 0; i < offset; i++) cal.appendChild(document.createElement("span"));
    for (var d = first; d < first + count; d++) {
      var b = document.createElement("button");
      var marked = state.period.indexOf(d) >= 0;
      b.textContent = d - first + 1;
      b.dataset.day = d;
      b.className = (marked ? "period " : "") + (d === now ? "today " : "") +
        (result && d === result.nextStart ? "predicted" : "");
      b.setAttribute("aria-pressed", marked);
      b.setAttribute("aria-label", nice(d));
      b.disabled = d > now;
      cal.appendChild(b);
    }
  }

  function renderChart(result) {
    var chart = $("chart"), summary = $("summary");
    if (!result) {
      summary.textContent = CycleModel.runs(state.period).length < 3
        ? "Mark at least 3 periods (or import a CSV) to get a prediction."
        : "No prediction: the log is too far past the usual cycle. Is a period missing?";
    } else {
      var p = result.startProb[result.days.indexOf(result.nextStart)];
      summary.innerHTML = "Next start most likely <b>" + nice(result.nextStart) + "</b> (" +
        Math.round(p * 100) + "%)" +
        (result.nextStart < today() ? "<br><small>This date has passed. Please update the log.</small>" : "");
    }
    $("year").hidden = !result;
    $("year").setAttribute("aria-pressed", showYear);
    $("year-hint").hidden = !(result && showYear);
    chart.hidden = !state.period.length;
    if (chart.hidden) return;

    var hover = "%{x|%d.%m.%Y}: %{y:.0%}";
    var traces = [{
      type: "bar", name: "period", x: state.period.map(iso),
      y: state.period.map(function () { return 1; }), width: DAY,
      marker: { color: "#c62828" }, hovertemplate: "%{x|%d.%m.%Y}<extra>period</extra>"
    }];
    if (result) {
      var x = result.days.map(iso), next = iso(result.nextStart);
      traces.push({ type: "bar", name: "start", x: x, y: result.startProb, width: DAY,
        marker: { color: "orange" }, opacity: 0.7, hovertemplate: hover + "<extra>start</extra>" });
      traces.push({ type: "scatter", mode: "lines", name: "pain", x: x, y: result.painProb,
        line: { color: "royalblue" }, hovertemplate: hover + "<extra>pain</extra>" });
      traces.push({ type: "scatter", mode: "lines", name: "predicted start", x: [next, next], y: [0, 1],
        line: { color: "#222", dash: "dash" }, hoverinfo: "skip" });
    }
    var center = result ? result.nextStart : knownUntil();
    var range = [center - 45, center + 15];
    if (result && showYear) {
      var now = today();
      range = [now - 30, now + 365];
      var ahead = CycleModel.forecast(state.period, knownUntil(), now + 365)
        .filter(function (p) { return p.start + p.duration > now; });
      var days = [], info = [];
      ahead.forEach(function (p) {
        for (var i = 0; i < p.duration; i++) {
          days.push(iso(p.start + i));
          info.push(nice(p.start) + " to " + nice(p.start + p.duration - 1));
        }
      });
      // drawn first, so the probabilities of the next start stay visible on top
      traces.unshift({ type: "bar", name: "expected period", x: days,
        y: days.map(function () { return 1; }), width: DAY, marker: { color: "#ef9a9a" },
        customdata: info, hovertemplate: "%{customdata}<extra>expected period</extra>" });
      // one horizontal line per period, separated by nulls
      var rx = [], ry = [], text = [];
      ahead.forEach(function (p) {
        var label = nice(p.low) + " to " + nice(p.high);
        rx.push(iso(p.low), iso(p.start), iso(p.high), null);
        ry.push(0.9, 0.9, 0.9, null);
        text.push(label, label, label, null);
      });
      traces.push({ type: "scatter", mode: "lines", name: "start range (80%)", x: rx, y: ry,
        line: { color: "#8e2430", width: 3 }, customdata: text,
        hovertemplate: "start %{customdata}<extra>80% range</extra>" });
    }
    Plotly.react(chart, traces, {
      barmode: "overlay", dragmode: "pan",
      margin: { l: 40, r: 8, t: 40, b: 30 },
      legend: { orientation: "h", x: 0, y: -0.45, yanchor: "top" },
      xaxis: {
        type: "date", range: range.map(iso), rangeslider: {},
        rangeselector: { buttons: [
          { count: 2, label: "2m", step: "month", stepmode: "backward" },
          { count: 6, label: "6m", step: "month", stepmode: "backward" },
          { step: "all", label: "all" }] }
      },
      yaxis: { range: [0, 1.05], tickformat: ".0%", fixedrange: true }
    }, { responsive: true, displayModeBar: false, scrollZoom: true });
  }

  // two-finger zoom of the date axis
  (function () {
    var chart = $("chart"), start = null;
    function spread(e) { return Math.max(Math.abs(e.touches[0].clientX - e.touches[1].clientX), 20); }
    chart.addEventListener("touchstart", function (e) {
      if (e.touches.length !== 2) return;
      var range = chart._fullLayout.xaxis.range.map(function (v) {
        return chart._fullLayout.xaxis.r2l(v);
      });
      start = { spread: spread(e), mid: (range[0] + range[1]) / 2, half: (range[1] - range[0]) / 2 };
      e.stopPropagation();
    }, true);
    chart.addEventListener("touchmove", function (e) {
      if (!start || e.touches.length !== 2) return;
      e.preventDefault();
      e.stopPropagation();
      var half = Math.min(Math.max(start.half * start.spread / spread(e), 3 * DAY), 1500 * DAY);
      var l2r = chart._fullLayout.xaxis.l2r;
      Plotly.relayout(chart, { "xaxis.range": [l2r(start.mid - half), l2r(start.mid + half)] });
    }, { capture: true, passive: false });
    chart.addEventListener("touchend", function (e) { if (e.touches.length < 2) start = null; });
  })();

  function render() {
    var until = knownUntil();
    var result = CycleModel.predict(state.period, until);
    renderCalendar(result);
    renderChart(result);
    $("known").textContent = until === null ? "" : "Log complete up to " + nice(until) + ".";
  }

  $("calendar").addEventListener("click", function (e) {
    var day = Number(e.target.dataset.day);
    if (!day) return;
    var i = state.period.indexOf(day);
    if (i >= 0) state.period.splice(i, 1); else state.period.push(day);
    save(); render();
  });
  $("prev").onclick = function () { month--; if (month < 0) { month = 11; year--; } render(); };
  $("next").onclick = function () { month++; if (month > 11) { month = 0; year++; } render(); };
  $("year").onclick = function () { showYear = !showYear; render(); };
  $("uptodate").onclick = function () { state.knownUntil = today(); save(); render(); };

  // CSV format of data/data.csv: date (dd.mm.yy),period (1 or empty), one row per day
  $("import").onclick = function () { $("file").click(); };
  $("file").onchange = function () {
    var file = this.files[0], input = this;
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var period = [], all = [];
      reader.result.split(/\r?\n/).forEach(function (line) {
        var m = line.match(/^(\d{2})\.(\d{2})\.(\d{2}),\s*(1?)/);
        if (!m) return;
        var day = toDay(2000 + Number(m[3]), m[2] - 1, Number(m[1]));
        all.push(day);
        if (m[4] === "1") period.push(day);
      });
      input.value = "";
      if (!all.length) return alert("No rows like 05.12.25,1 found.");
      if (state.period.length && !confirm("Replace the data on this device?")) return;
      state = {
        period: period,
        firstDay: Math.min.apply(null, all),
        // rows for future days are not observations yet
        knownUntil: Math.min(Math.max.apply(null, all), today())
      };
      save(); render();
    };
    reader.readAsText(file);
  };
  $("export").onclick = function () {
    var until = knownUntil();
    if (until === null) return alert("Nothing to export yet.");
    var from = Math.min.apply(null, state.period.concat(state.firstDay === null ? [until] : [state.firstDay]));
    var rows = ["date,period"];
    for (var d = from; d <= until; d++) {
      var s = iso(d).split("-");
      rows.push(s[2] + "." + s[1] + "." + s[0].slice(2) + "," + (state.period.indexOf(d) >= 0 ? "1" : ""));
    }
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([rows.join("\n") + "\n"], { type: "text/csv" }));
    a.download = "data.csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  render();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
})();
