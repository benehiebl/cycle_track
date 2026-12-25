// Models from notebooks/baseline.ipynb. Days are integers (days since 1970-01-01).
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

    var maxDur = Math.max.apply(null, durs);
    var stillOn = [1];
    for (k = 1; k <= maxDur; k++) {
      var longer = durs.filter(function (d) { return d > k; }).length;
      stillOn.push((longer + 0.5) / (durs.length + 1));
    }
    return daily(r[r.length - 1].start, knownUntil, mean, scale, n - 1, stillOn);
  }

  // Probabilities per day for a Student-t distributed cycle length.
  // stillOn[k]: probability that the period lasts into its k-th day after the start.
  function daily(lastStart, knownUntil, mean, scale, df, stillOn) {
    var days = [], startProb = [], total = 0, i;
    for (i = 1; i <= 90; i++) {
      var p = tCdf((i + 0.5 - mean) / scale, df) - tCdf((i - 0.5 - mean) / scale, df);
      if (lastStart + i <= knownUntil) p = 0; // logged days without a new start
      days.push(lastStart + i);
      startProb.push(p);
      total += p;
    }
    // the log reaches so far past the usual cycle that no estimate makes sense
    if (total < 0.01) return null;
    startProb = startProb.map(function (p) { return p / total; });

    var painProb = days.map(function (_, j) {
      var sum = 0;
      for (var m = 0; m < stillOn.length && m <= j; m++) sum += startProb[j - m] * stillOn[m];
      return sum;
    });

    var best = startProb.indexOf(Math.max.apply(null, startProb));
    return { days: days, startProb: startProb, painProb: painProb, nextStart: days[best] };
  }

  // --- random forest ---

  function random(seed) { // mulberry32, fixed seed so the chart does not jump around
    return function () {
      var t = seed = (seed + 0x6D2B79F5) | 0;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function average(a) { return a.reduce(function (s, v) { return s + v; }, 0) / a.length; }

  // regression tree: split on the smallest squared error until no split is possible
  function tree(X, y, rows) {
    var best = null;
    function sse(part) {
      var m = average(part.map(function (i) { return y[i]; }));
      return part.reduce(function (s, i) { return s + (y[i] - m) * (y[i] - m); }, 0);
    }
    if (rows.some(function (i) { return y[i] !== y[rows[0]]; })) {
      X[0].forEach(function (_, f) {
        var values = rows.map(function (i) { return X[i][f]; })
          .sort(function (a, b) { return a - b; });
        for (var v = 1; v < values.length; v++) {
          if (values[v] === values[v - 1]) continue;
          var cut = (values[v] + values[v - 1]) / 2;
          var left = rows.filter(function (i) { return X[i][f] <= cut; });
          var right = rows.filter(function (i) { return X[i][f] > cut; });
          var error = sse(left) + sse(right);
          if (!best || error < best.error) best = { error: error, f: f, cut: cut, left: left, right: right };
        }
      });
    }
    if (!best) {
      var value = average(rows.map(function (i) { return y[i]; }));
      return function () { return value; };
    }
    var l = tree(X, y, best.left), r = tree(X, y, best.right);
    return function (x) { return x[best.f] <= best.cut ? l(x) : r(x); };
  }

  // mean prediction for x of 100 trees, each grown on a bootstrap sample
  function forest(X, y, x) {
    var rand = random(1), sum = 0;
    var draw = function () { return Math.floor(rand() * X.length); };
    for (var t = 0; t < 100; t++) sum += tree(X, y, X.map(draw))(x);
    return sum / 100;
  }

  var FOREST_MIN_PERIODS = 7;
  var cache = {};

  // Predicts the next cycle length and period duration from the last completed
  // cycle length and the last duration. The uncertainty comes from the errors
  // the forest made on past cycles, each predicted from earlier cycles only.
  function predictForest(periodDays, knownUntil) {
    var r = runs(periodDays);
    if (r.length < FOREST_MIN_PERIODS) return null;
    var durs = r.map(function (p) { return p.end - p.start + 1; });
    var lengths = [], i;
    for (i = 1; i < r.length; i++) lengths.push(r[i].start - r[i - 1].start);

    var key = lengths.join() + "|" + durs.join();
    if (cache.key !== key) {
      var X = [], len = [], dur = [];
      for (i = 1; i < lengths.length; i++) {
        X.push([lengths[i - 1], durs[i]]);
        len.push(lengths[i]);
        dur.push(durs[i + 1]);
      }
      var lenErrors = [], durErrors = [];
      // at most the last 24 cycles, to stay fast with a long log
      for (i = Math.max(2, X.length - 24); i < X.length; i++) {
        var past = X.slice(0, i);
        lenErrors.push(len[i] - forest(past, len.slice(0, i), X[i]));
        durErrors.push(dur[i] - forest(past, dur.slice(0, i), X[i]));
      }
      var x = [lengths[lengths.length - 1], durs[durs.length - 1]];
      cache = {
        key: key,
        length: forest(X, len, x),
        duration: forest(X, dur, x),
        lenErrors: lenErrors,
        durErrors: durErrors
      };
    }

    var errors = cache.lenErrors;
    var scale = Math.max(Math.sqrt(average(errors.map(function (e) { return e * e; }))), 0.5);
    var samples = cache.durErrors.map(function (e) { return Math.round(cache.duration + e); });
    var stillOn = [1];
    for (var k = 1; k < Math.max.apply(null, samples); k++) {
      var longer = samples.filter(function (d) { return d > k; }).length;
      stillOn.push((longer + 0.5) / (samples.length + 1));
    }
    return daily(r[r.length - 1].start, knownUntil, cache.length, scale, errors.length, stillOn);
  }

  // Start probability per day, for the next start and all later ones up to the day
  // `end`. The distributions get wider and flatter with every further cycle.
  // `peaks` holds the most likely start day of each cycle, `cycles` the separate
  // distribution of each cycle as {day: probability}.
  function forecast(periodDays, knownUntil, end) {
    var next = predict(periodDays, knownUntil);
    if (!next) return null;
    var r = runs(periodDays), n = r.length - 1, i, k;
    var mean = (r[n].start - r[0].start) / n, variance = 0;
    for (i = 1; i <= n; i++) variance += Math.pow(r[i].start - r[i - 1].start - mean, 2) / (n - 1);

    var prob = {}, peaks = [next.nextStart], cycles = [{}];
    next.days.forEach(function (d, j) { prob[d] = cycles[0][d] = next.startProb[j]; });
    for (k = 2; ; k++) {
      var center = next.nextStart + (k - 1) * mean;
      if (center > end) break;
      peaks.push(Math.round(center));
      var cycle = {};
      cycles.push(cycle);
      // k cycles of random length, plus the uncertainty of the mean length
      var scale = Math.max(Math.sqrt(variance * (k + k * k / n)), 0.5);
      for (var d = Math.floor(center - 5 * scale); d <= Math.ceil(center + 5 * scale); d++) {
        var p = tCdf((d + 0.5 - center) / scale, n - 1) - tCdf((d - 0.5 - center) / scale, n - 1);
        cycle[d] = p;
        prob[d] = (prob[d] || 0) + p;
      }
    }
    var days = Object.keys(prob).map(Number).filter(function (d) { return d <= end; })
      .sort(function (a, b) { return a - b; });
    return { days: days, startProb: days.map(function (d) { return prob[d]; }), peaks: peaks, cycles: cycles };
  }

  // The most probable days of one cycle ({day: probability}) that together hold
  // `share` of its probability.
  function likelyDays(cycle, share) {
    var days = Object.keys(cycle).map(Number).sort(function (a, b) { return cycle[b] - cycle[a]; });
    var total = days.reduce(function (s, d) { return s + cycle[d]; }, 0);
    var out = [], sum = 0;
    for (var i = 0; i < days.length && sum < share * total; i++) {
      out.push(days[i]);
      sum += cycle[days[i]];
    }
    return out;
  }

  var api = { likelyDays: likelyDays, predict: predict, predictForest: predictForest,
    FOREST_MIN_PERIODS: FOREST_MIN_PERIODS, forecast: forecast, runs: runs };
  if (typeof module !== "undefined") module.exports = api;
  else root.CycleModel = api;
})(this);
