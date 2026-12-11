// ---------------------------------------------------------------------------
// app.js - FitTrack frontend (vanilla JavaScript, no build step)
//
// 1. "My Plan" tab: sends the form to POST /api/plan and renders the
//    calorie targets, macros and weekly workout plan.
// 2. "Daily Log" tab: stores weight / calories / workouts in localStorage
//    and shows progress against the calorie target.
// ---------------------------------------------------------------------------

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// localStorage can throw (private mode, storage disabled), so wrap it.
const store = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
  },
};

// ---------- Tabs ----------
$$(".tab").forEach((btn) =>
  btn.addEventListener("click", () => {
    $$(".tab").forEach((b) => b.classList.toggle("active", b === btn));
    $$(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${btn.dataset.tab}`));
    if (btn.dataset.tab === "track") renderLog();
  })
);

// ---------- Units toggle ----------
function currentUnits() {
  return $('input[name="units"]:checked').value;
}
function applyUnits() {
  const imperial = currentUnits() === "imperial";
  $(".imperial-only").classList.toggle("hidden", !imperial);
  $(".metric-only").classList.toggle("hidden", imperial);
  $$(".u-weight").forEach((el) => (el.textContent = imperial ? "(lb)" : "(kg)"));
  $('#plan-form [name="weight"]').placeholder = imperial ? "170" : "77";
}
$$('input[name="units"]').forEach((r) => r.addEventListener("change", () => { applyUnits(); renderLog(); }));

// ---------- Plan form ----------
const form = $("#plan-form");

// Restore the last profile so returning users don't retype everything.
const savedProfile = store.get("fittrack.profile", null);
if (savedProfile) {
  for (const [k, v] of Object.entries(savedProfile)) {
    const els = form.querySelectorAll(`[name="${k}"]`);
    els.forEach((el) => {
      if (el.type === "radio") el.checked = el.value === v;
      else el.value = v;
    });
  }
}
applyUnits();

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  data.days = Number(data.days);
  const errBox = $("#form-errors");
  errBox.classList.add("hidden");

  const btn = form.querySelector("button[type=submit]");
  btn.disabled = true;
  btn.textContent = "Calculating…";
  try {
    // Static version (GitHub Pages): no server, so do the math in the browser.
    const errors = [...FitCalc.validate(data), ...FitPlans.validatePlanInput(data)];
    if (errors.length) throw new Error(errors.join("\n"));
    const json = { nutrition: FitCalc.calculate(data), workout: FitPlans.buildPlan(data) };

    store.set("fittrack.profile", data);
    store.set("fittrack.plan", json);
    renderResults(json);
    if (window.innerWidth < 860) $("#results").scrollIntoView({ behavior: "smooth" });
  } catch (err) {
    errBox.innerHTML = `<ul>${err.message.split("\n").map((m) => `<li>${esc(m)}</li>`).join("")}</ul>`;
    errBox.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Build my plan";
  }
});

function renderResults({ nutrition: n, workout: w }) {
  const m = n.macros;
  const kcal = { p: m.proteinG * 4, c: m.carbsG * 4, f: m.fatG * 9 };
  const total = kcal.p + kcal.c + kcal.f;
  const pct = (x) => ((x / total) * 100).toFixed(0);
  const adj = n.adjustment === 0 ? "maintenance" : `${n.adjustment > 0 ? "+" : ""}${n.adjustment} kcal vs. maintenance`;

  const days = w.week
    .map((d) =>
      d.type === "rest"
        ? `<details class="day rest"><summary><span class="dname">${d.day}</span>${esc(d.title)}<span class="chev">›</span></summary>
             <div class="day-body"><p class="cardio">${esc(d.note)}</p></div></details>`
        : `<details class="day"><summary><span class="dname">${d.day}</span><b>${esc(d.title)}</b><span class="chev">›</span></summary>
             <div class="day-body">
               <table><thead><tr><th>Exercise</th><th>Sets</th><th>Reps</th><th>Rest</th></tr></thead><tbody>
               ${d.exercises.map((x) => `<tr><td>${esc(x.name)}</td><td>${x.sets}</td><td>${esc(x.reps)}</td><td>${esc(x.rest)}</td></tr>`).join("")}
               </tbody></table>
               <p class="cardio">🏃 ${esc(d.cardio)}</p>
             </div></details>`
    )
    .join("");

  $("#results").innerHTML = `
    <div class="card">
      <span class="pill">${esc(n.inputs.goal)}</span>
      <div class="hero" style="margin-top:.6rem">
        <div class="hero-number">${n.targetCalories.toLocaleString()} <small>kcal / day</small></div>
        <div class="muted">${adj}<br>${esc(n.expectedWeeklyChange)}</div>
      </div>
      <div class="stat-grid">
        <div class="stat"><div class="v">${n.tdee.toLocaleString()}</div><div class="k">Maintenance (TDEE)</div></div>
        <div class="stat"><div class="v">${n.bmr.toLocaleString()}</div><div class="k">BMR (at rest)</div></div>
        <div class="stat"><div class="v">${n.bmi.value}</div><div class="k">BMI · ${esc(n.bmi.category)}</div></div>
        <div class="stat"><div class="v">${n.waterLiters} L</div><div class="k">Water / day</div></div>
      </div>
      ${n.warnings.map((x) => `<div class="warning">⚠️ ${esc(x)}</div>`).join("")}
    </div>

    <div class="card">
      <h2>Daily macros</h2>
      <div class="macro-bar">
        <div style="width:${pct(kcal.p)}%;background:var(--protein)"></div>
        <div style="width:${pct(kcal.c)}%;background:var(--carbs)"></div>
        <div style="width:${pct(kcal.f)}%;background:var(--fat)"></div>
      </div>
      <div class="macro-legend">
        <div><span class="dot" style="background:var(--protein)"></span>Protein<div class="g">${m.proteinG} g</div><span class="muted small">${pct(kcal.p)}% of calories</span></div>
        <div><span class="dot" style="background:var(--carbs)"></span>Carbs<div class="g">${m.carbsG} g</div><span class="muted small">${pct(kcal.c)}% of calories</span></div>
        <div><span class="dot" style="background:var(--fat)"></span>Fat<div class="g">${m.fatG} g</div><span class="muted small">${pct(kcal.f)}% of calories</span></div>
      </div>
    </div>

    <div class="card">
      <h2>Weekly workout plan</h2>
      <p class="muted" style="margin:0">${esc(w.summary)}. ${esc(w.focus)}</p>
      <p class="small" style="margin:.5rem 0 0"><b>Warm-up:</b> ${esc(w.warmup)}</p>
      <div class="week">${days}</div>
    </div>

    <div class="card">
      <h2>Tips</h2>
      <ul class="tips">${w.tips.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
    </div>`;

  // Open the first workout day so the plan isn't all collapsed.
  const first = $("#results details.day:not(.rest)");
  if (first) first.open = true;
}

// Show the last plan on page load.
const savedPlan = store.get("fittrack.plan", null);
if (savedPlan) renderResults(savedPlan);

// ---------- Daily log ----------
const logForm = $("#log-form");
logForm.date.valueAsDate = new Date();

function getLog() {
  return store.get("fittrack.log", []);
}

logForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(logForm));
  if (!d.weight && !d.calories && !d.workout) return;
  // Store weight in kg internally so switching units doesn't corrupt history.
  const weightKg = d.weight ? (currentUnits() === "imperial" ? Number(d.weight) / 2.20462 : Number(d.weight)) : null;
  const entry = { date: d.date, weightKg, calories: d.calories ? Number(d.calories) : null, workout: d.workout || null };
  const log = getLog().filter((x) => x.date !== d.date); // one entry per day; re-saving replaces it
  log.push(entry);
  log.sort((a, b) => a.date.localeCompare(b.date));
  store.set("fittrack.log", log);
  logForm.weight.value = "";
  logForm.calories.value = "";
  logForm.workout.value = "";
  renderLog();
});

$("#clear-log").addEventListener("click", () => {
  if (getLog().length && confirm("Delete all log entries?")) {
    store.set("fittrack.log", []);
    renderLog();
  }
});

function renderLog() {
  const log = getLog();
  const plan = store.get("fittrack.plan", null);
  const target = plan?.nutrition.targetCalories;
  const imperial = currentUnits() === "imperial";
  const fmtW = (kg) => (kg == null ? "—" : imperial ? `${(kg * 2.20462).toFixed(1)} lb` : `${kg.toFixed(1)} kg`);

  const weights = log.filter((x) => x.weightKg != null);
  const cals = log.filter((x) => x.calories != null);
  const avgCal = cals.length ? Math.round(cals.reduce((s, x) => s + x.calories, 0) / cals.length) : null;
  const change = weights.length > 1 ? weights.at(-1).weightKg - weights[0].weightKg : null;
  const workouts = log.filter((x) => x.workout && x.workout !== "").length;
  const changeStr = change == null ? "—" : `${change > 0 ? "+" : ""}${fmtW(change).replace(/^-/, "−")}`;

  $("#track-stats").innerHTML = `
    <div class="stat"><div class="v">${weights.length ? fmtW(weights.at(-1).weightKg) : "—"}</div><div class="k">Latest weight</div></div>
    <div class="stat"><div class="v">${changeStr}</div><div class="k">Change since first entry</div></div>
    <div class="stat"><div class="v">${avgCal ? avgCal.toLocaleString() : "—"}</div><div class="k">Avg calories${target ? ` (target ${target.toLocaleString()})` : ""}</div></div>
    <div class="stat"><div class="v">${workouts}</div><div class="k">Workouts logged</div></div>`;

  $("#weight-chart").innerHTML = weights.length > 1 ? weightChart(weights, imperial) :
    `<p class="muted small">Log your weight on two or more days to see a trend line.${target ? "" : " Build a plan first to compare calories to your target."}</p>`;

  const labels = { done: "✅ Completed", partial: "🟡 Partial", cardio: "🏃 Cardio" };
  $("#log-table").innerHTML = log.length
    ? `<table><thead><tr><th>Date</th><th>Weight</th><th>Calories</th><th>Workout</th></tr></thead><tbody>
       ${[...log].reverse().map((x) => {
         const diff = target && x.calories != null ? x.calories - target : null;
         const diffStr = diff == null ? "" : ` <span class="muted small">(${diff > 0 ? "+" : ""}${diff})</span>`;
         return `<tr><td>${esc(x.date)}</td><td>${fmtW(x.weightKg)}</td><td>${x.calories ?? "—"}${diffStr}</td><td>${labels[x.workout] || "—"}</td></tr>`;
       }).join("")}
       </tbody></table>`
    : `<p class="muted small">No entries yet.</p>`;
}

// Simple SVG line chart (no chart library needed).
function weightChart(points, imperial) {
  const W = 600, H = 180, P = 32;
  const vals = points.map((p) => (imperial ? p.weightKg * 2.20462 : p.weightKg));
  const min = Math.min(...vals), max = Math.max(...vals);
  const pad = Math.max(1, (max - min) * 0.15);
  const lo = min - pad, hi = max + pad;
  const x = (i) => P + (i * (W - 2 * P)) / (vals.length - 1);
  const y = (v) => H - P + 8 - ((v - lo) / (hi - lo)) * (H - 2 * P);
  const line = vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Weight trend">
    <line x1="${P}" x2="${W - P}" y1="${H - P + 8}" y2="${H - P + 8}" stroke="var(--line)" />
    <text x="${P - 4}" y="${y(max) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${max.toFixed(1)}</text>
    <text x="${P - 4}" y="${y(min) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${min.toFixed(1)}</text>
    <path d="${line}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
    ${vals.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="3.5" fill="var(--accent)"><title>${esc(points[i].date)}: ${v.toFixed(1)}</title></circle>`).join("")}
    <text x="${P}" y="${H - 2}" font-size="11" fill="var(--muted)">${esc(points[0].date)}</text>
    <text x="${W - P}" y="${H - 2}" font-size="11" fill="var(--muted)" text-anchor="end">${esc(points.at(-1).date)}</text>
  </svg>`;
}

// ---------- Environment badge (dev / prod) ----------
$("#env").textContent = "personal (GitHub Pages)";
