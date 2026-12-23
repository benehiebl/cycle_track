// Same model as notebooks/baseline.ipynb. Days are integers (days since 1970-01-01).
(function (root) {
  "use strict";

  function logGamma(x) { // Lanczos approximation, x > 0
    var c = [76.18009172947146, -86.50532032941677, 24.01409824083091,
      -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    var t = x + 5.5, s = 1.000000000190015, i;
    t -= (x + 0.5) * Math.log(t);
    for (i = 0; i < 6; i++) s += c[i] / (x + 1 + i);
    return -t + Math.log(2.5066282746310005 * s / x);
  }

  function betaFraction(a, b, x) { // continued fraction (Lentz)
    var tiny = 1e-30, c = 1, d = 1 - (a + b) * x / (a + 1), h, m, aa, k;
    d = 1 / (Math.abs(d) < tiny ? tiny : d);
    h = d;
    for (m = 1; m <= 200; m++) {
      var terms = [
        m * (b - m) * x / ((a + 2 * m - 1) * (a + 2 * m)),
        -(a + m) * (a + b + m) * x / ((a + 2 * m) * (a + 2 * m + 1))];
      for (k = 0; k < 2; k++) {
        aa = terms[k];
        d = 1 + aa * d; if (Math.abs(d) < tiny) d = tiny;
        c = 1 + aa / c; if (Math.abs(c) < tiny) c = tiny;
        d = 1 / d;
        h *= d * c;
      }
      if (Math.abs(d * c - 1) < 1e-14) break;
    }
    return h;
  }

  function incompleteBeta(x, a, b) { // regularized I_x(a, b)
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    var front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) +
      a * Math.log(x) + b * Math.log(1 - x));
    return x < (a + 1) / (a + b + 2)
      ? front * betaFraction(a, b, x) / a
      : 1 - front * betaFraction(b, a, 1 - x) / b;
  }

  function tCdf(t, df) {
    var tail = 0.5 * incompleteBeta(df / (df + t * t), df / 2, 0.5);
    return t > 0 ? 1 - tail : tail;
  }

  // group period days into runs
  function runs(periodDays) {
    var sorted = periodDays.slice().sort(function (a, b) { return a - b; });
    var out = [];
    sorted.forEach(function (d) {
      var last = out[out.length - 1];
      if (last && d <= last.end + 1) last.end = d;
      else out.push({ start: d, end: d });
    });
    return out;
  }

  // periodDays: days with period; knownUntil: last day the log is complete for.
  // Returns null if there are fewer than 3 periods.
  function predict(periodDays, knownUntil) {
    var r = runs(periodDays);
    if (r.length < 3) return null;
    var lengths = [], durs = r.map(function (p) { return p.end - p.start + 1; });
    var i, k;
    for (i = 1; i < r.length; i++) lengths.push(r[i].start - r[i - 1].start);

    var n = lengths.length;
    var mean = lengths.reduce(function (a, b) { return a + b; }, 0) / n;
    var variance = lengths.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / (n - 1);
    // floor avoids a zero width if all cycles so far had the same length
    var scale = Math.max(Math.sqrt(variance * (1 + 1 / n)), 0.5);

    var lastStart = r[r.length - 1].start;
    var days = [], startProb = [], total = 0;
    for (i = 1; i <= 90; i++) {
      var p = tCdf((i + 0.5 - mean) / scale, n - 1) - tCdf((i - 0.5 - mean) / scale, n - 1);
      if (lastStart + i <= knownUntil) p = 0; // logged days without a new start
      days.push(lastStart + i);
      startProb.push(p);
      total += p;
    }
    // the log reaches so far past the usual cycle that no estimate makes sense
    if (total < 0.01) return null;
    startProb = startProb.map(function (p) { return p / total; });

    var maxDur = Math.max.apply(null, durs);
    var stillOn = [1];
    for (k = 1; k <= maxDur; k++) {
      var longer = durs.filter(function (d) { return d > k; }).length;
      stillOn.push((longer + 0.5) / (durs.length + 1));
    }
    var painProb = days.map(function (_, j) {
      var sum = 0;
      for (var m = 0; m < stillOn.length && m <= j; m++) sum += startProb[j - m] * stillOn[m];
      return sum;
    });

    var best = startProb.indexOf(Math.max.apply(null, startProb));
    return { days: days, startProb: startProb, painProb: painProb, nextStart: days[best] };
  }

  // Start probability per day, for the next start and all later ones up to the day
  // `end`. The distributions get wider and flatter with every further cycle.
  // `peaks` holds the most likely start day of each cycle.
  function forecast(periodDays, knownUntil, end) {
    var next = predict(periodDays, knownUntil);
    if (!next) return null;
    var r = runs(periodDays), n = r.length - 1, i, k;
    var mean = (r[n].start - r[0].start) / n, variance = 0;
    for (i = 1; i <= n; i++) variance += Math.pow(r[i].start - r[i - 1].start - mean, 2) / (n - 1);

    var prob = {}, peaks = [next.nextStart];
    next.days.forEach(function (d, j) { prob[d] = next.startProb[j]; });
    for (k = 2; ; k++) {
      var center = next.nextStart + (k - 1) * mean;
      if (center > end) break;
      peaks.push(Math.round(center));
      // k cycles of random length, plus the uncertainty of the mean length
      var scale = Math.max(Math.sqrt(variance * (k + k * k / n)), 0.5);
      for (var d = Math.floor(center - 5 * scale); d <= Math.ceil(center + 5 * scale); d++) {
        var p = tCdf((d + 0.5 - center) / scale, n - 1) - tCdf((d - 0.5 - center) / scale, n - 1);
        prob[d] = (prob[d] || 0) + p;
      }
    }
    var days = Object.keys(prob).map(Number).filter(function (d) { return d <= end; })
      .sort(function (a, b) { return a - b; });
    return { days: days, startProb: days.map(function (d) { return prob[d]; }), peaks: peaks };
  }

  var api = { predict: predict, forecast: forecast, runs: runs };
  if (typeof module !== "undefined") module.exports = api;
  else root.CycleModel = api;
})(this);
