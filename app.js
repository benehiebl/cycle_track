(function () {
  "use strict";
  var DAY = 86400000, KEY = "cycle-data-v1", MODEL_KEY = "cycle-model";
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
  var useForest = localStorage.getItem(MODEL_KEY) === "forest";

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
    var prob = {}, likely = {};
    if (result) {
      // the forest only predicts the next cycle; otherwise take all cycles that
      // can reach into the shown month
      var cycles;
      if (useForest) {
        var next = {};
        result.days.forEach(function (day, j) { next[day] = result.startProb[j]; });
        cycles = [next];
      } else cycles = CycleModel.forecast(state.period, knownUntil(), first + count + 60).cycles;
      cycles.forEach(function (cycle) {
        Object.keys(cycle).forEach(function (day) { prob[day] = (prob[day] || 0) + cycle[day]; });
        CycleModel.likelyDays(cycle, 0.75).forEach(function (day) { likely[day] = true; });
      });
    }
    for (var i = 0; i < offset; i++) cal.appendChild(document.createElement("span"));
    for (var d = first; d < first + count; d++) {
      var b = document.createElement("button");
      var marked = state.period.indexOf(d) >= 0;
      b.textContent = d - first + 1;
      b.dataset.day = d;
      b.className = (marked ? "period " : "") + (d === now ? "today " : "") +
        (likely[d] ? "likely " : "") + (result && d === result.nextStart ? "predicted" : "");
      b.setAttribute("aria-pressed", marked);
      var label = nice(d);
      if (prob[d] >= 0.005) {
        var small = document.createElement("small");
        small.textContent = Math.round(prob[d] * 100) + "%";
        b.appendChild(small);
        label += ", start probability " + small.textContent;
      }
      b.setAttribute("aria-label", label);
      b.disabled = d > now;
      cal.appendChild(b);
    }
  }

  function renderChart(result) {
    var chart = $("chart"), summary = $("summary"), starts;
    if (!result) {
      var min = useForest ? CycleModel.FOREST_MIN_PERIODS : 3;
      summary.textContent = CycleModel.runs(state.period).length < min
        ? "Mark at least " + min + " periods (or import a CSV) to get a prediction."
        : "No prediction: the log is too far past the usual cycle. Is a period missing?";
    } else {
      var p = result.startProb[result.days.indexOf(result.nextStart)];
      summary.innerHTML = "Next start most likely <b>" + nice(result.nextStart) + "</b> (" +
        Math.round(p * 100) + "%)" +
        (result.nextStart < today() ? "<br><small>This date has passed. Please update the log.</small>" : "");
    }
    $("statistical").setAttribute("aria-pressed", !useForest);
    $("forest").setAttribute("aria-pressed", useForest);
    // the forest only predicts the next cycle
    var yearly = showYear && !useForest;
    $("year").hidden = !result || useForest;
    $("year").setAttribute("aria-pressed", showYear);
    $("year-hint").hidden = !(result && yearly);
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
      starts = yearly ? CycleModel.forecast(state.period, knownUntil(), today() + 365) : result;
      traces.push({ type: "bar", name: "start", x: starts.days.map(iso), y: starts.startProb, width: DAY,
        marker: { color: "orange" }, opacity: 0.7, hovertemplate: hover + "<extra>start</extra>" });
      traces.push({ type: "scatter", mode: "lines", name: "pain", x: x, y: result.painProb,
        line: { color: "royalblue" }, hovertemplate: hover + "<extra>pain</extra>" });
      traces.push({ type: "scatter", mode: "lines", name: "predicted start", x: [next, next], y: [0, 1],
        line: { color: "#222", dash: "dash" }, hoverinfo: "skip" });
    }
    var center = result ? result.nextStart : knownUntil();
    var range = [center - 45, center + 15];
    var top = 1.05, peaks = result ? [result.nextStart] : [], lineTop = 1;
    if (result && yearly) {
      // only the prediction: no logged periods, and the y axis fits the probabilities
      range = [Math.min(today(), result.nextStart) - 7, today() + 365];
      traces.shift();
      peaks = starts.peaks.filter(function (d) { return d <= today() + 365; });
      lineTop = 1.05 * Math.max.apply(null, starts.startProb.concat(result.painProb));
      top = 1.35 * lineTop; // room for the date tags
      // one dashed line per cycle, separated by nulls
      var line = traces[traces.length - 1];
      line.x = []; line.y = [];
      peaks.forEach(function (d) {
        line.x.push(iso(d), iso(d), null);
        line.y.push(0, lineTop, null);
      });
    }
    Plotly.react(chart, traces, {
      barmode: "overlay", dragmode: "pan",
      // date tag on top of each dashed line, upright when there are many
      annotations: peaks.map(function (d) {
        var s = nice(d);
        return { x: iso(d), y: lineTop, yanchor: "bottom", showarrow: false,
          text: yearly ? s.slice(0, 6) : s, textangle: yearly ? -90 : 0,
          font: { size: 13, color: "#222" }, bgcolor: "#fff", bordercolor: "#999",
          borderwidth: 1, borderpad: 2 };
      }),
      margin: { l: 40, r: 8, t: 40, b: 30 },
      legend: { orientation: "h", x: 0, y: -0.45, yanchor: "top" },
      xaxis: {
        type: "date", range: range.map(iso), rangeslider: {},
        rangeselector: { buttons: [
          { count: 2, label: "2m", step: "month", stepmode: "backward" },
          { count: 6, label: "6m", step: "month", stepmode: "backward" },
          { step: "all", label: "all" }] }
      },
      yaxis: { range: [0, yearly && result ? top : 1.15], tickformat: ".0%", fixedrange: true }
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
    var result = (useForest ? CycleModel.predictForest : CycleModel.predict)(state.period, until);
    renderCalendar(result);
    renderChart(result);
    $("known").textContent = until === null ? "" : "Log complete up to " + nice(until) + ".";
  }

  $("calendar").addEventListener("click", function (e) {
    var button = e.target.closest("button");
    var day = button && Number(button.dataset.day);
    if (!day) return;
    var i = state.period.indexOf(day);
    if (i >= 0) state.period.splice(i, 1); else state.period.push(day);
    save(); render();
  });
  $("prev").onclick = function () { month--; if (month < 0) { month = 11; year--; } render(); };
  $("next").onclick = function () { month++; if (month > 11) { month = 0; year++; } render(); };
  $("year").onclick = function () { showYear = !showYear; render(); };
  function selectModel(forest) {
    useForest = forest;
    localStorage.setItem(MODEL_KEY, forest ? "forest" : "statistical");
    render();
  }
  $("statistical").onclick = function () { selectModel(false); };
  $("forest").onclick = function () { selectModel(true); };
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
