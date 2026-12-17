// ---------------------------------------------------------------------------
// FitTrack (personal) - runs entirely in the browser.
//
// Tabs:  Plan     - calorie/macro targets + weekly workout plan
//        Workout  - log sets and weights for today's workout
//        Log      - weight, meals, progress, adaptive target, backup
//
// Everything is saved in localStorage under these keys:
// ---------------------------------------------------------------------------
const KEYS = {
  settings: "fittrack.settings", // { units, theme, tab }
  profile: "fittrack.profile", // last plan form values
  plan: "fittrack.plan", // { nutrition, workout }
  override: "fittrack.targetOverride", // { targetCalories, maintenance, setOn } from adaptive estimate
  log: "fittrack.log", // [{ date, weightKg, meals: [{id,name,calories,protein}], workout }]
  lifts: "fittrack.lifts", // { [date]: { day, title, mode, swaps?, exercises: { [name]: { weightKg, sets: [bool], reps } } } }
  foods: "fittrack.foods", // saved (starred) meals: [{ name, calories, protein }]
  custom: "fittrack.custom", // { swaps: {"Title|Exercise": "New"}, added: {Title: [names]}, modes: {Title: mode} }
};
const LB_PER_KG = 2.20462;
const KCAL_PER_KG = 7700; // energy in ~1 kg of body weight change

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => Math.random().toString(36).slice(2, 9);

const store = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch { /* storage full or disabled */ }
  },
};

// ---------- Dates (local time, YYYY-MM-DD) ----------
const pad = (n) => String(n).padStart(2, "0");
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseIso = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const todayIso = () => isoOf(new Date());
const addDays = (s, n) => { const d = parseIso(s); d.setDate(d.getDate() + n); return isoOf(d); };
const daysBetween = (a, b) => Math.round((parseIso(b) - parseIso(a)) / 86400000);
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const weekdayOf = (s) => WEEKDAYS[parseIso(s).getDay()];
const prettyDate = (s) => parseIso(s).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
const shortDate = (s) => parseIso(s).toLocaleDateString(undefined, { month: "short", day: "numeric" });

// ---------- Settings: units + theme ----------
const settings = Object.assign({ units: null, theme: null, tab: null, autoRest: true, sound: true }, store.get(KEYS.settings, {}));
if (!settings.units) settings.units = store.get(KEYS.profile, {})?.units || "imperial"; // carry over old choice
const saveSettings = () => store.set(KEYS.settings, settings);
const imperial = () => settings.units === "imperial";
const wUnit = () => (imperial() ? "lb" : "kg");
const toDisplay = (kg) => (imperial() ? kg * LB_PER_KG : kg);
const fromDisplay = (v) => (imperial() ? v / LB_PER_KG : v);
const fmtBody = (kg) => (kg == null ? "—" : `${toDisplay(kg).toFixed(1)} ${wUnit()}`);
const fmtLift = (kg) => { const v = Math.round(toDisplay(kg) * 2) / 2; return `${Number.isInteger(v) ? v : v.toFixed(1)} ${wUnit()}`; };
const liftInputValue = (kg) => { if (kg == null) return ""; const v = Math.round(toDisplay(kg) * 2) / 2; return String(v); };

function applyTheme() {
  const dark = settings.theme ? settings.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  $("#theme-btn").textContent = dark ? "☀️" : "🌙";
  $("#theme-btn").title = dark ? "Switch to light mode" : "Switch to dark mode";
  $('meta[name="theme-color"]').setAttribute("content", dark ? "#18201c" : "#1f8a5b");
}
$("#theme-btn").addEventListener("click", () => {
  settings.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  saveSettings();
  applyTheme();
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (!settings.theme) applyTheme(); });

function applyUnits() {
  $$("#units-toggle button").forEach((b) => b.classList.toggle("active", b.dataset.units === settings.units));
  $(".imperial-only").classList.toggle("hidden", !imperial());
  $(".metric-only").classList.toggle("hidden", imperial());
  $$(".u-weight").forEach((el) => (el.textContent = `(${wUnit()})`));
  $('#plan-form [name="weight"]').placeholder = imperial() ? "170" : "77";
}
$$("#units-toggle button").forEach((b) =>
  b.addEventListener("click", () => {
    if (b.dataset.units === settings.units) return;
    convertPlanFormUnits(b.dataset.units);
    settings.units = b.dataset.units;
    saveSettings();
    applyUnits();
    renderAll();
  })
);

// When switching units, convert whatever is typed in the plan form.
function convertPlanFormUnits(next) {
  const f = $("#plan-form");
  const w = parseFloat(f.weight.value);
  if (next === "metric") {
    if (w) f.weight.value = (w / LB_PER_KG).toFixed(1);
    const totalIn = (parseFloat(f.heightFt.value) || 0) * 12 + (parseFloat(f.heightIn.value) || 0);
    if (totalIn) f.heightCm.value = Math.round(totalIn * 2.54);
  } else {
    if (w) f.weight.value = (w * LB_PER_KG).toFixed(1);
    const cm = parseFloat(f.heightCm.value);
    if (cm) {
      const totalIn = Math.round(cm / 2.54);
      f.heightFt.value = Math.floor(totalIn / 12);
      f.heightIn.value = totalIn % 12;
    }
  }
}

// ---------- Tabs ----------
function showTab(name) {
  $$(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  $$(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${name}`));
  settings.tab = name;
  saveSettings();
  if (name === "track") renderLog();
  if (name === "workout") renderWorkout();
}
$$(".tab").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));

// ---------- Data helpers ----------
function getLog() {
  const log = store.get(KEYS.log, []);
  let migrated = false;
  for (const e of log) {
    // v1 entries had a single "calories" number. Turn it into one meal.
    if (!Array.isArray(e.meals)) {
      e.meals = e.calories != null ? [{ id: uid(), name: "Daily total", calories: Number(e.calories), protein: null }] : [];
      delete e.calories;
      migrated = true;
    }
    if (e.weightKg === undefined) e.weightKg = null;
    if (e.workout === undefined) e.workout = null;
  }
  if (migrated) store.set(KEYS.log, log);
  return log;
}
function saveLog(log) {
  log.sort((a, b) => a.date.localeCompare(b.date));
  store.set(KEYS.log, log);
}
function updateDay(date, mutate) {
  const log = getLog();
  let e = log.find((x) => x.date === date);
  if (!e) { e = { date, weightKg: null, meals: [], workout: null }; log.push(e); }
  mutate(e);
  if (e.weightKg == null && !e.meals.length && !e.workout) log.splice(log.indexOf(e), 1); // drop empty days
  saveLog(log);
}
const dayCalories = (e) => (e.meals.length ? e.meals.reduce((s, m) => s + (Number(m.calories) || 0), 0) : null);
const dayProtein = (e) => {
  const withP = e.meals.filter((m) => m.protein != null && m.protein !== "");
  return withP.length ? withP.reduce((s, m) => s + Number(m.protein), 0) : null;
};
const getPlan = () => store.get(KEYS.plan, null);
const getOverride = () => store.get(KEYS.override, null);
const currentTarget = () => { const p = getPlan(); return p ? getOverride()?.targetCalories ?? p.nutrition.targetCalories : null; };
const proteinGoal = () => getPlan()?.nutrition.macros.proteinG ?? null;

// =====================================================================
// PLAN TAB
// =====================================================================
const form = $("#plan-form");
const savedProfile = store.get(KEYS.profile, null);
if (savedProfile) {
  for (const [k, v] of Object.entries(savedProfile)) {
    form.querySelectorAll(`[name="${k}"]`).forEach((el) => {
      if (el.type === "radio") el.checked = el.value === v;
      else el.value = v;
    });
  }
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  data.units = settings.units;
  data.days = Number(data.days);
  const errBox = $("#form-errors");
  errBox.classList.add("hidden");
  const errors = [...FitCalc.validate(data), ...FitPlans.validatePlanInput(data)];
  if (errors.length) {
    errBox.innerHTML = `<ul>${errors.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>`;
    errBox.classList.remove("hidden");
    return;
  }
  const plan = { nutrition: FitCalc.calculate(data), workout: FitPlans.buildPlan(data) };
  store.set(KEYS.profile, data);
  store.set(KEYS.plan, plan);
  store.set(KEYS.override, null); // new plan = start from the formula again
  workoutState.dayIdx = null;
  renderResults();
  if (window.innerWidth < 860) $("#results").scrollIntoView({ behavior: "smooth" });
});

function renderResults() {
  const plan = getPlan();
  if (!plan) return;
  const { nutrition: n, workout: w } = plan;
  const override = getOverride();
  const target = currentTarget();
  const m = n.macros;
  // Carbs absorb any change from an adjusted target; protein and fat stay put.
  const carbsG = Math.max(0, Math.round((target - m.proteinG * 4 - m.fatG * 9) / 4));
  const kcal = { p: m.proteinG * 4, c: carbsG * 4, f: m.fatG * 9 };
  const total = kcal.p + kcal.c + kcal.f || 1;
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
        <div class="hero-number">${target.toLocaleString()} <small>kcal / day</small></div>
        <div class="muted">${override ? "Adjusted from your logged data" : adj}<br>${esc(n.expectedWeeklyChange)}</div>
      </div>
      ${override ? `<div class="note">📈 Your target was updated to <b>${target.toLocaleString()}</b> on ${shortDate(override.setOn)} using your real weight and calorie data (estimated maintenance ≈ ${override.maintenance.toLocaleString()} kcal). The formula's target was ${n.targetCalories.toLocaleString()}. <button class="link-btn" id="reset-override">Go back to the formula</button></div>` : ""}
      <div class="stat-grid">
        <div class="stat"><div class="v">${n.tdee.toLocaleString()}</div><div class="k">Maintenance (formula)</div></div>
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
        <div><span class="dot" style="background:var(--carbs)"></span>Carbs<div class="g">${carbsG} g</div><span class="muted small">${pct(kcal.c)}% of calories</span></div>
        <div><span class="dot" style="background:var(--fat)"></span>Fat<div class="g">${m.fatG} g</div><span class="muted small">${pct(kcal.f)}% of calories</span></div>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h2>Weekly workout plan</h2><button class="btn ghost small" id="go-workout">Log today's workout →</button></div>
      <p class="muted" style="margin:0">${esc(w.summary)}. ${esc(w.focus)}</p>
      <p class="small" style="margin:.5rem 0 0"><b>Warm-up:</b> ${esc(w.warmup)}</p>
      <p class="small muted" style="margin:.4rem 0 0">💡 On the Workout tab you can switch any session to <b>Intensity</b> (heavy, low reps) or <b>Volume</b> (more sets and reps), swap exercises, and use a rest timer.</p>
      <div class="week">${days}</div>
    </div>

    <div class="card">
      <h2>Tips</h2>
      <ul class="tips">${w.tips.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
    </div>`;

  const first = $("#results details.day:not(.rest)");
  if (first) first.open = true;
  $("#go-workout").addEventListener("click", () => showTab("workout"));
  const reset = $("#reset-override");
  if (reset) reset.addEventListener("click", () => { store.set(KEYS.override, null); renderAll(); });
}

// =====================================================================
// WORKOUT TAB - focus (standard / intensity / volume), set logging,
// weight suggestions, rest timer, lift history, exercise swaps
// =====================================================================
const workoutState = { date: todayIso(), dayIdx: null, mode: null, open: new Set(), adding: false };

// Session focus. "main" = the first two exercises of the day (the big lifts),
// "acc" = accessories. Timed and conditioning work is never changed.
const MODES = {
  standard: { label: "Standard", hint: "Your plan as written" },
  intensity: {
    label: "Intensity", hint: "Heavy, low reps",
    main: { sets: 5, reps: "3-5", rest: "3 min" }, acc: { sets: 3, reps: "6-8", rest: "2 min" },
    tip: "Heavy day: do 2–3 lighter warm-up sets first, use a spotter or safety pins, and end a set as soon as your form breaks down.",
  },
  volume: {
    label: "Volume", hint: "More sets & reps",
    main: { sets: 5, reps: "10-12", rest: "75 sec" }, acc: { sets: 4, reps: "12-15", rest: "45 sec" },
    tip: "Volume day: lighter weights and more total work. Keep rests short and form strict as you get tired.",
  },
};

// Exercises grouped by movement, for swapping.
const SWAP_GROUPS = {
  "Squat / legs": ["Barbell Back Squat", "Front Squat", "Goblet Squat", "Leg Press", "Hack Squat", "Bulgarian Split Squat", "Walking Lunges", "Reverse Lunges", "Step-ups", "Leg Extension"],
  "Hinge / hamstrings": ["Deadlift", "Romanian Deadlift", "Single-leg RDL", "Trap Bar Deadlift", "Hip Thrust", "Glute Bridge", "Leg Curl", "Good Morning"],
  "Chest / push": ["Bench Press", "Incline Dumbbell Press", "Dumbbell Bench Press", "Machine Chest Press", "Push-ups", "Decline Push-ups", "Dips", "Cable Fly"],
  "Back / pull": ["Bent-over Barbell Row", "Dumbbell Row", "Seated Cable Row", "Chest-supported Row", "Inverted Row", "Lat Pulldown", "Pull-ups / Lat Pulldown", "Pull-ups / Band Pulldown", "Band Pulldown / Pull-ups", "Band Pulldown", "Chin-ups", "Face Pull", "Band Pull-apart"],
  "Shoulders": ["Overhead Press", "Dumbbell Shoulder Press", "Arnold Press", "Pike Push-ups", "Lateral Raise", "Band Lateral Raise", "Rear Delt Fly"],
  "Arms": ["Dumbbell Curl", "Barbell Curl", "Hammer Curl", "Band Curl", "Triceps Pushdown", "Overhead Triceps Extension", "Bench Dips", "Skull Crushers"],
  "Calves": ["Standing Calf Raise", "Single-leg Calf Raise", "Seated Calf Raise"],
  "Core": ["Plank", "Side Plank", "Dead Bug", "Hanging Knee Raise", "Lying Leg Raise", "Russian Twist", "Cable Crunch", "Ab Wheel Rollout"],
  "Conditioning": ["Kettlebell Swing", "Jump Squats", "Rowing Machine (intervals)", "Burpees", "Farmer's Carry", "Mountain Climbers", "Bike Sprints", "Battle Ropes"],
};
const swapGroupOf = (name) => Object.keys(SWAP_GROUPS).find((g) => SWAP_GROUPS[g].includes(name)) || null;
const LOWER_BODY = /squat|deadlift|leg press|rdl|lunge|hip thrust|step-up|good morning|split squat/i;

const getCustom = () => Object.assign({ swaps: {}, added: {}, modes: {} }, store.get(KEYS.custom, {}));
const saveCustom = (c) => store.set(KEYS.custom, c);
const repsMid = (r) => { const n = (String(r).match(/\d+/g) || []).map(Number); return n.length ? n.reduce((a, b) => a + b) / n.length : null; };
const restSeconds = (r) => { const m = String(r).match(/(\d+)/); if (!m) return 60; return /min/.test(r) ? Number(m[1]) * 60 : Number(m[1]); };

function workoutDays(plan) {
  return plan.workout.week.filter((d) => d.type === "workout");
}
function getSession(date, title) {
  const s = store.get(KEYS.lifts, {})[date];
  return s && s.title === title ? s : null;
}

// Build today's exercise list: plan → permanent swaps → today's swaps → added → focus mode.
function sessionExercises(plan, d, date) {
  const profile = store.get(KEYS.profile, {}) || {};
  const rx = FitPlans.PRESCRIPTIONS[profile.goal] || FitPlans.PRESCRIPTIONS.maintain;
  const custom = getCustom();
  const sess = getSession(date, d.title);
  const mode = workoutState.mode || sess?.mode || custom.modes[d.title] || "standard";

  let list = d.exercises.map((ex) => ({
    ...ex, orig: ex.name,
    timed: /sec/.test(ex.reps) && !/on \//.test(ex.reps),
    conditioning: /on \//.test(ex.reps),
  }));
  (custom.added[d.title] || []).forEach((name) =>
    list.push({ name, orig: name, sets: rx.sets, reps: rx.reps, rest: rx.rest, added: true, timed: false, conditioning: false })
  );
  list = list.map((ex) => {
    const today = sess?.swaps?.[ex.orig];
    const perm = custom.swaps[`${d.title}|${ex.orig}`];
    const name = today || perm || ex.orig;
    return { ...ex, name, swapped: name !== ex.orig, swapScope: today ? "today" : perm ? "always" : null };
  });
  if (mode !== "standard") {
    list = list.map((ex, i) => (ex.timed || ex.conditioning ? ex : { ...ex, ...MODES[mode][!ex.added && i < 2 ? "main" : "acc"] }));
  }
  return { mode, list, sess };
}

// All earlier sessions of an exercise, newest first.
function sessionsFor(name, beforeDate) {
  const lifts = store.get(KEYS.lifts, {});
  return Object.keys(lifts).filter((d) => !beforeDate || d < beforeDate).sort().reverse()
    .map((d) => ({ date: d, mode: lifts[d].mode || "standard", ...(lifts[d].exercises?.[name] || {}) }))
    .filter((r) => r.weightKg != null || r.sets?.some(Boolean));
}

// Progressive overload: same focus as last time → add weight if every set was
// finished, otherwise repeat it. Different focus → convert with an estimated
// 1-rep max (Epley), leaving about 1 rep in reserve.
function suggestWeight(ex, mode, date) {
  if (ex.timed) return null;
  const withW = sessionsFor(ex.name, date).filter((h) => h.weightKg != null);
  if (!withW.length) return null;
  const step = imperial() ? 5 : 2.5;
  const roundPlate = (v) => Math.max(step, Math.round(v / step) * step);
  const same = withW.find((h) => h.mode === mode);
  if (same) {
    const allDone = same.sets?.length && same.sets.every(Boolean);
    if (allDone) {
      const inc = LOWER_BODY.test(ex.name) ? step * 2 : step;
      return { kg: fromDisplay(roundPlate(toDisplay(same.weightKg) + inc)), why: `you finished every set at ${fmtLift(same.weightKg)} last time` };
    }
    return { kg: same.weightKg, why: `repeat ${fmtLift(same.weightKg)} and finish every set this time` };
  }
  const ref = withW[0];
  const refReps = repsMid(ref.reps || ""), targetReps = repsMid(ex.reps);
  if (!refReps || !targetReps) return null;
  const oneRm = ref.weightKg * (1 + refReps / 30);
  const kg = oneRm / (1 + (targetReps + 1) / 30);
  return { kg: fromDisplay(roundPlate(toDisplay(kg))), why: `estimated from ${fmtLift(ref.weightKg)} × ${esc(ref.reps)} on ${shortDate(ref.date)}` };
}

function miniChart(points) {
  const W = 520, H = 120, L = 40, R = 10, T = 10, B = 20;
  const vals = points.map((p) => toDisplay(p.kg));
  const min = Math.min(...vals), max = Math.max(...vals);
  const pad = Math.max(2.5, (max - min) * 0.15), lo = min - pad, hi = max + pad;
  const span = Math.max(1, daysBetween(points[0].date, points.at(-1).date));
  const x = (p) => L + (daysBetween(points[0].date, p.date) / span) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const d = vals.map((v, i) => `${i ? "L" : "M"}${x(points[i]).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Weight used over time">
    <text x="${L - 6}" y="${y(max) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${Math.round(max)}</text>
    <text x="${L - 6}" y="${y(min) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${Math.round(min)}</text>
    <path d="${d}" fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round" />
    ${vals.map((v, i) => `<circle cx="${x(points[i])}" cy="${y(v)}" r="3.5" fill="var(--accent)"><title>${points[i].date}: ${v} ${wUnit()}</title></circle>`).join("")}
    <text x="${L}" y="${H - 4}" font-size="11" fill="var(--muted)">${shortDate(points[0].date)}</text>
    <text x="${W - R}" y="${H - 4}" font-size="11" fill="var(--muted)" text-anchor="end">${shortDate(points.at(-1).date)}</text>
  </svg>`;
}

function historyPanel(ex) {
  const all = sessionsFor(ex.name, null);
  if (!all.length) return `<div class="panel muted">No history for ${esc(ex.name)} yet.</div>`;
  const pts = all.filter((h) => h.weightKg != null).reverse().map((h) => ({ date: h.date, kg: h.weightKg }));
  const best = pts.length ? Math.max(...pts.map((p) => p.kg)) : null;
  return `<div class="panel">
    ${pts.length > 1 ? miniChart(pts) : ""}
    ${best != null ? `<div>Best: <b>${fmtLift(best)}</b>${pts.length > 1 ? ` · first: ${fmtLift(pts[0].kg)}` : ""}</div>` : ""}
    <ul class="hist-list">${all.slice(0, 6).map((h) => `<li><span>${shortDate(h.date)} · ${MODES[h.mode]?.label || "Standard"}</span><span><b>${h.weightKg != null ? fmtLift(h.weightKg) : "bodyweight"}</b> · ${(h.sets || []).filter(Boolean).length}/${(h.sets || []).length} sets${h.reps ? ` × ${esc(h.reps)}` : ""}</span></li>`).join("")}</ul>
  </div>`;
}

function swapPanel(ex, title) {
  const group = swapGroupOf(ex.orig) || swapGroupOf(ex.name);
  const options = group ? SWAP_GROUPS[group] : Object.values(SWAP_GROUPS).flat();
  const opts = options.map((n) => `<option ${n === ex.name ? "selected" : ""}>${esc(n)}</option>`).join("");
  if (ex.added) {
    return `<div class="panel" data-swap="${esc(ex.orig)}">You added this exercise to every ${esc(title)}.
      <div style="margin-top:.5rem"><button type="button" class="btn ghost small danger" data-remove-added="${esc(ex.orig)}">Remove from ${esc(title)}</button></div></div>`;
  }
  return `<div class="panel" data-swap="${esc(ex.orig)}">
    <div class="row"><select class="swap-select" aria-label="Replacement exercise">${opts}<option value="__custom">Other (type it)…</option></select></div>
    <input type="text" class="swap-custom hidden" placeholder="Exercise name" maxlength="40" style="margin-top:.5rem" />
    <label class="check"><input type="radio" name="scope-${esc(ex.orig)}" value="today" checked /> Just today</label>
    <label class="check"><input type="radio" name="scope-${esc(ex.orig)}" value="always" /> Every ${esc(title)} from now on</label>
    <div class="btn-row" style="margin-top:.4rem">
      <button type="button" class="btn primary small" data-swap-save style="width:auto">Swap</button>
      ${ex.swapped ? `<button type="button" class="btn ghost small" data-swap-reset>Back to ${esc(ex.orig)}</button>` : ""}
    </div>
    <p class="muted small" style="margin:.5rem 0 0">Swapping in a different movement? Keep it similar (same muscle group) so the plan stays balanced.</p>
  </div>`;
}

function renderWorkout() {
  const plan = getPlan();
  const side = $("#workout-side");
  const view = $("#workout-view");
  if (!plan) {
    side.innerHTML = `<h2>Workout</h2><p class="muted">Build your plan first, then log your sets and weights here.</p>`;
    view.innerHTML = `<div class="card empty-state"><div class="big-emoji">🏋️</div><h2>No plan yet</h2><p>Your workout log uses the exercises from your weekly plan.</p><button class="btn primary" id="wk-go-plan">Build my plan</button></div>`;
    $("#wk-go-plan").addEventListener("click", () => showTab("plan"));
    return;
  }
  const days = workoutDays(plan);
  if (workoutState.dayIdx == null) {
    const saved = store.get(KEYS.lifts, {})[workoutState.date];
    let idx = saved ? days.findIndex((d) => d.title === saved.title && d.day === saved.day) : -1;
    if (idx < 0 && saved) idx = days.findIndex((d) => d.title === saved.title);
    if (idx < 0) idx = days.findIndex((d) => d.day === weekdayOf(workoutState.date));
    workoutState.dayIdx = idx; // -1 = rest day
  }
  const d = workoutState.dayIdx >= 0 ? days[workoutState.dayIdx] : null;
  const custom = getCustom();
  const { mode, list } = d ? sessionExercises(plan, d, workoutState.date) : { mode: "standard", list: [] };

  side.innerHTML = `
    <h2>Workout</h2>
    <label class="field"><span class="lbl">Date</span><input type="date" id="wk-date" value="${workoutState.date}" /></label>
    <label class="field"><span class="lbl">Which workout?</span>
      <select id="wk-day">
        ${workoutState.dayIdx < 0 ? `<option value="-1" selected>Rest day (${weekdayOf(workoutState.date)})</option>` : ""}
        ${days.map((x, i) => `<option value="${i}" ${i === workoutState.dayIdx ? "selected" : ""}>${x.day} · ${esc(x.title)}</option>`).join("")}
      </select>
    </label>
    ${d ? `
    <div class="side-section">
      <span class="lbl">Session focus</span>
      <div class="focus-seg" id="wk-mode">
        ${Object.entries(MODES).map(([k, m]) => `<button type="button" data-mode="${k}" class="${k === mode ? "active" : ""}">${m.label}<small>${m.hint}</small></button>`).join("")}
      </div>
      <label class="check"><input type="checkbox" id="wk-mode-default" ${custom.modes[d.title] === mode && mode !== "standard" ? "checked" : ""} ${mode === "standard" ? "disabled" : ""} /> Make ${esc(MODES[mode].label.toLowerCase())} the default for every ${esc(d.title)}</label>
    </div>` : ""}
    <div class="side-section">
      <label class="check"><input type="checkbox" id="wk-auto-rest" ${settings.autoRest ? "checked" : ""} /> Start rest timer when I finish a set</label>
      <label class="check"><input type="checkbox" id="wk-sound" ${settings.sound ? "checked" : ""} /> Beep when rest is over</label>
    </div>
    <p class="saved-note small" id="wk-saved"></p>`;

  $("#wk-date").addEventListener("change", (e) => {
    if (!e.target.value) return;
    Object.assign(workoutState, { date: e.target.value, dayIdx: null, mode: null });
    workoutState.open.clear();
    renderWorkout();
  });
  $("#wk-day").addEventListener("change", (e) => {
    Object.assign(workoutState, { dayIdx: Number(e.target.value), mode: null });
    workoutState.open.clear();
    renderWorkout();
  });
  $("#wk-auto-rest").addEventListener("change", (e) => { settings.autoRest = e.target.checked; saveSettings(); });
  $("#wk-sound").addEventListener("change", (e) => { settings.sound = e.target.checked; saveSettings(); if (e.target.checked) ensureAudio(); });

  if (!d) {
    const restNote = plan.workout.week.find((x) => x.day === weekdayOf(workoutState.date))?.note || "";
    view.innerHTML = `<div class="card empty-state"><div class="big-emoji">😴</div><h2>${prettyDate(workoutState.date)} is a rest day</h2><p>${esc(restNote)}</p><p class="small">Training anyway? Pick a workout from the list.</p></div>`;
    return;
  }

  $$("#wk-mode button").forEach((b) => b.addEventListener("click", () => {
    workoutState.mode = b.dataset.mode;
    saveWorkout(d, { quiet: true });
  }));
  $("#wk-mode-default").addEventListener("change", (e) => {
    const c = getCustom();
    if (e.target.checked) c.modes[d.title] = mode; else delete c.modes[d.title];
    saveCustom(c);
  });

  const sess = getSession(workoutState.date, d.title);
  const rec = sess?.exercises || {};
  const exHtml = list.map((ex, i) => {
    const r = rec[ex.name] || {};
    const setsDone = r.sets || [];
    const allDone = setsDone.length >= ex.sets && setsDone.slice(0, ex.sets).every(Boolean);
    const last = sessionsFor(ex.name, workoutState.date)[0];
    const lastTxt = last
      ? `Last time (${shortDate(last.date)}${last.mode !== "standard" ? `, ${MODES[last.mode].label.toLowerCase()}` : ""}): ${last.weightKg != null ? `<b>${fmtLift(last.weightKg)}</b> · ` : ""}${(last.sets || []).filter(Boolean).length}/${(last.sets || []).length} sets`
      : "First time logging this one.";
    const sug = suggestWeight(ex, mode, workoutState.date);
    const sugHtml = sug && liftInputValue(sug.kg) !== liftInputValue(r.weightKg)
      ? `<div class="ex-suggest">💡 Try <b>${fmtLift(sug.kg)}</b> <span class="why">(${sug.why})</span> <button type="button" class="link-btn" data-use="${i}" data-kg="${sug.kg}">Use</button></div>`
      : "";
    const histOpen = workoutState.open.has(`h:${ex.orig}`);
    const swapOpen = workoutState.open.has(`s:${ex.orig}`);
    return `<div class="ex-card ${allDone ? "complete" : ""}" data-i="${i}">
      <div class="ex-head">
        <span class="ex-name">${esc(ex.name)}${ex.swapped ? `<span class="swapped-tag">(swapped for ${esc(ex.orig)}${ex.swapScope === "today" ? ", today" : ""})</span>` : ""}${ex.added ? `<span class="swapped-tag">(added)</span>` : ""}</span>
        <span class="ex-actions">
          <button type="button" data-toggle="h:${esc(ex.orig)}" class="${histOpen ? "on" : ""}" title="History">📈</button>
          <button type="button" data-toggle="s:${esc(ex.orig)}" class="${swapOpen ? "on" : ""}" title="Swap exercise">⇄</button>
        </span>
      </div>
      <div class="ex-target">${ex.sets} × ${esc(ex.reps)} · rest ${esc(ex.rest)}</div>
      <div class="ex-last">${lastTxt}</div>
      ${sugHtml}
      <div class="ex-row">
        ${ex.timed ? "" : `<label class="ex-weight"><input type="number" class="w-in" min="0" step="0.5" inputmode="decimal" placeholder="${wUnit()}" value="${liftInputValue(r.weightKg)}" aria-label="Weight in ${wUnit()}" /></label>`}
        <div class="set-chips">
          ${Array.from({ length: ex.sets }, (_, s) => `<label class="set-chip"><input type="checkbox" class="s-in" data-set="${s}" ${setsDone[s] ? "checked" : ""} /><span>Set ${s + 1}</span></label>`).join("")}
        </div>
      </div>
      ${histOpen ? historyPanel(ex) : ""}
      ${swapOpen ? swapPanel(ex, d.title) : ""}
    </div>`;
  }).join("");

  const totalSets = list.reduce((s, ex) => s + ex.sets, 0);
  const doneSets = list.reduce((s, ex) => s + (rec[ex.name]?.sets || []).slice(0, ex.sets).filter(Boolean).length, 0);
  const allLib = Object.entries(SWAP_GROUPS).map(([g, l]) => `<optgroup label="${esc(g)}">${l.map((n) => `<option>${esc(n)}</option>`).join("")}</optgroup>`).join("");

  view.innerHTML = `
    <div class="card">
      <div class="card-head"><h2>${esc(d.title)}${mode !== "standard" ? `<span class="mode-badge ${mode}">${MODES[mode].label}</span>` : ""}</h2><span class="muted small">${prettyDate(workoutState.date)}</span></div>
      <div class="workout-progress"><div style="width:${totalSets ? (doneSets / totalSets) * 100 : 0}%"></div></div>
      <p class="muted small" style="margin:0 0 .6rem">${doneSets} of ${totalSets} sets done · Warm-up: ${esc(plan.workout.warmup)}</p>
      ${mode !== "standard" ? `<div class="warning" style="margin:0 0 1rem">${esc(MODES[mode].tip)}</div>` : ""}
      ${exHtml}
      <div class="add-ex">
        ${workoutState.adding
          ? `<div class="panel"><div class="row"><select id="add-select" aria-label="Exercise to add">${allLib}<option value="__custom">Other (type it)…</option></select></div>
             <input type="text" id="add-custom" class="hidden" placeholder="Exercise name" maxlength="40" style="margin-top:.5rem" />
             <p class="muted small" style="margin:.4rem 0">Gets added to every ${esc(d.title)}.</p>
             <div class="btn-row"><button type="button" class="btn primary small" id="add-save" style="width:auto">Add</button><button type="button" class="btn ghost small" id="add-cancel">Cancel</button></div></div>`
          : `<button type="button" class="btn ghost small" id="add-open">+ Add an exercise</button>`}
      </div>
      <p class="cardio">🏃 ${esc(d.cardio)}</p>
    </div>`;

  // Inputs auto-save; finishing a set starts the rest timer.
  $$("#workout-view .w-in").forEach((inp) => inp.addEventListener("change", () => saveWorkout(d)));
  $$("#workout-view .s-in").forEach((inp) => inp.addEventListener("change", () => {
    if (inp.checked) ensureAudio();
    const card = inp.closest(".ex-card");
    const i = Number(card.dataset.i), s = Number(inp.dataset.set);
    saveWorkout(d);
    if (inp.checked && settings.autoRest) {
      const ex = list[i];
      const nextLabel = s + 1 < ex.sets ? `${ex.name}: set ${s + 2} next` : list[i + 1] ? `Next: ${list[i + 1].name}` : null;
      if (nextLabel) startRest(restSeconds(ex.rest), nextLabel);
      else { stopRest(); showToast("Workout done! 🎉 Nice work."); }
    }
  }));
  $$("#workout-view [data-use]").forEach((b) => b.addEventListener("click", () => {
    const card = $(`#workout-view .ex-card[data-i="${b.dataset.use}"]`);
    $(".w-in", card).value = liftInputValue(Number(b.dataset.kg));
    saveWorkout(d);
  }));
  $$("#workout-view [data-toggle]").forEach((b) => b.addEventListener("click", () => {
    const key = b.dataset.toggle;
    workoutState.open.has(key) ? workoutState.open.delete(key) : workoutState.open.add(key);
    renderWorkout();
  }));
  $$("#workout-view [data-swap]").forEach((panel) => {
    const orig = panel.dataset.swap;
    const sel = $(".swap-select", panel), txt = $(".swap-custom", panel);
    if (sel) sel.addEventListener("change", () => txt.classList.toggle("hidden", sel.value !== "__custom"));
    const save = $("[data-swap-save]", panel);
    if (save) save.addEventListener("click", () => {
      const name = (sel.value === "__custom" ? txt.value.trim() : sel.value) || orig;
      const scope = $("input[type=radio]:checked", panel).value;
      applySwap(d, orig, name, scope);
    });
    const reset = $("[data-swap-reset]", panel);
    if (reset) reset.addEventListener("click", () => applySwap(d, orig, orig, "reset"));
    const rm = $("[data-remove-added]", panel);
    if (rm) rm.addEventListener("click", () => {
      const c = getCustom();
      c.added[d.title] = (c.added[d.title] || []).filter((n) => n !== orig);
      saveCustom(c);
      workoutState.open.delete(`s:${orig}`);
      renderWorkout();
    });
  });
  if (workoutState.adding) {
    const sel = $("#add-select"), txt = $("#add-custom");
    sel.addEventListener("change", () => txt.classList.toggle("hidden", sel.value !== "__custom"));
    $("#add-save").addEventListener("click", () => {
      const name = sel.value === "__custom" ? txt.value.trim() : sel.value;
      if (!name) return;
      const c = getCustom();
      const cur = c.added[d.title] || [];
      if (!cur.includes(name) && !list.some((x) => x.name === name)) c.added[d.title] = [...cur, name];
      saveCustom(c);
      workoutState.adding = false;
      renderWorkout();
    });
    $("#add-cancel").addEventListener("click", () => { workoutState.adding = false; renderWorkout(); });
  } else {
    $("#add-open").addEventListener("click", () => { workoutState.adding = true; renderWorkout(); });
  }
}

function applySwap(d, orig, name, scope) {
  const lifts = store.get(KEYS.lifts, {});
  const c = getCustom();
  const key = `${d.title}|${orig}`;
  let sess = lifts[workoutState.date]?.title === d.title ? lifts[workoutState.date] : null;
  const clearToday = () => { if (sess?.swaps) delete sess.swaps[orig]; };
  if (scope === "reset") { delete c.swaps[key]; clearToday(); }
  else if (scope === "always") { if (name === orig) delete c.swaps[key]; else c.swaps[key] = name; clearToday(); }
  else {
    if (!sess) sess = lifts[workoutState.date] = { day: d.day, title: d.title, mode: workoutState.mode || c.modes[d.title] || "standard", exercises: {} };
    sess.swaps = sess.swaps || {};
    if (name === orig) delete sess.swaps[orig]; else sess.swaps[orig] = name;
  }
  store.set(KEYS.lifts, lifts);
  saveCustom(c);
  workoutState.open.delete(`s:${orig}`);
  renderWorkout();
}

function saveWorkout(d, { quiet = false } = {}) {
  const plan = getPlan();
  const { mode, list, sess } = sessionExercises(plan, d, workoutState.date);
  const lifts = store.get(KEYS.lifts, {});
  const exercises = { ...(sess?.exercises || {}) };
  let done = 0, total = 0;
  $$("#workout-view .ex-card").forEach((card) => {
    const ex = list[Number(card.dataset.i)];
    if (!ex) return;
    const wIn = $(".w-in", card);
    const raw = wIn ? parseFloat(wIn.value) : NaN;
    const weightKg = Number.isFinite(raw) && raw >= 0 ? fromDisplay(raw) : null;
    const sets = $$(".s-in", card).map((c) => c.checked);
    total += sets.length;
    done += sets.filter(Boolean).length;
    if (weightKg != null || sets.some(Boolean)) exercises[ex.name] = { weightKg, sets, reps: ex.reps };
    else delete exercises[ex.name];
  });
  const swaps = sess?.swaps && Object.keys(sess.swaps).length ? sess.swaps : undefined;
  const defaultMode = getCustom().modes[d.title] || "standard";
  if (Object.keys(exercises).length || swaps || mode !== defaultMode) {
    lifts[workoutState.date] = { day: d.day, title: d.title, mode, exercises, ...(swaps ? { swaps } : {}) };
  } else delete lifts[workoutState.date];
  store.set(KEYS.lifts, lifts);
  workoutState.mode = null; // now stored on the session

  const status = done === 0 ? null : done === total ? "done" : "partial";
  updateDay(workoutState.date, (e) => {
    if (status) e.workout = status;
    else if (e.workout === "done" || e.workout === "partial") e.workout = null;
  });

  renderWorkout();
  if (!quiet) {
    const t = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    $("#wk-saved").textContent = `Saved ✓ ${t}${status ? ` · marked "${status === "done" ? "Completed" : "Partial"}" in your Log` : ""}`;
  }
}

// ---------- Rest timer ----------
const timer = { endsAt: 0, total: 0, label: "", id: null, hideId: null };
let audioCtx = null;
function ensureAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
  } catch { /* no audio */ }
}
function beep() {
  if (!settings.sound || !audioCtx) return;
  [0, 0.3, 0.6].forEach((t) => {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = 880;
    o.connect(g); g.connect(audioCtx.destination);
    const s = audioCtx.currentTime + t;
    g.gain.setValueAtTime(0.0001, s);
    g.gain.exponentialRampToValueAtTime(0.35, s + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, s + 0.2);
    o.start(s); o.stop(s + 0.22);
  });
}
const fmtClock = (sec) => `${Math.floor(sec / 60)}:${pad(sec % 60)}`;
function startRest(seconds, label) {
  clearInterval(timer.id); clearTimeout(timer.hideId);
  Object.assign(timer, { total: seconds, endsAt: Date.now() + seconds * 1000, label });
  $("#rest-bar").classList.remove("hidden", "done");
  document.body.classList.add("timer-on");
  tickRest();
  timer.id = setInterval(tickRest, 250);
}
function tickRest() {
  const left = Math.ceil((timer.endsAt - Date.now()) / 1000);
  if (left <= 0) return finishRest();
  $("#rest-time").textContent = fmtClock(left);
  $("#rest-label").textContent = `Rest · ${timer.label}`;
  $("#rest-fill").style.width = `${Math.max(0, Math.min(100, (1 - left / timer.total) * 100))}%`;
}
function finishRest() {
  clearInterval(timer.id);
  $("#rest-time").textContent = "Go!";
  $("#rest-label").textContent = timer.label;
  $("#rest-fill").style.width = "100%";
  $("#rest-bar").classList.add("done");
  beep();
  if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 200]);
  timer.hideId = setTimeout(stopRest, 8000);
}
function stopRest() {
  clearInterval(timer.id); clearTimeout(timer.hideId);
  $("#rest-bar").classList.add("hidden");
  document.body.classList.remove("timer-on");
}
$$("#rest-bar [data-rest]").forEach((b) => b.addEventListener("click", () => {
  const v = b.dataset.rest;
  if (v === "skip") return stopRest();
  if ($("#rest-bar").classList.contains("done")) return startRest(Math.max(5, Number(v)), timer.label);
  timer.endsAt += Number(v) * 1000;
  timer.total = Math.max(timer.total + Number(v), 1);
  tickRest();
}));
document.addEventListener("visibilitychange", () => { if (!document.hidden && !$("#rest-bar").classList.contains("hidden") && !$("#rest-bar").classList.contains("done")) tickRest(); });

// ---------- Undo toast (used by the Log tab too) ----------
let toastTimer = null, undoSnapshot = null;
const snapshotData = () => ({ log: localStorage.getItem(KEYS.log), lifts: localStorage.getItem(KEYS.lifts), foods: localStorage.getItem(KEYS.foods) });
function showToast(msg, snapshot = null) {
  undoSnapshot = snapshot;
  $("#toast-msg").textContent = msg;
  $("#toast-undo").classList.toggle("hidden", !snapshot);
  $("#toast").classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("#toast").classList.add("hidden"); undoSnapshot = null; }, 6000);
}
$("#toast-undo").addEventListener("click", () => {
  if (!undoSnapshot) return;
  try {
    for (const k of ["log", "lifts", "foods"]) {
      if (undoSnapshot[k] == null) localStorage.removeItem(KEYS[k]); else localStorage.setItem(KEYS[k], undoSnapshot[k]);
    }
  } catch { /* ignore */ }
  undoSnapshot = null;
  $("#toast").classList.add("hidden");
  renderAll();
});

// =====================================================================
// LOG TAB
// =====================================================================
const logState = { date: todayIso() };
const dayForm = $("#day-form");
const WORKOUT_LABELS = { done: "✅ Completed", partial: "🟡 Partial", cardio: "🏃 Cardio" };

function loadDayForm() {
  const e = getLog().find((x) => x.date === logState.date);
  dayForm.date.value = logState.date;
  dayForm.weight.value = e?.weightKg != null ? toDisplay(e.weightKg).toFixed(1) : "";
  dayForm.workout.value = e?.workout || "";
  $("#day-saved").textContent = "";
  $("#day-next").disabled = logState.date >= todayIso();
}
function setLogDate(date) {
  if (!date) return;
  logState.date = date;
  renderLog();
}
$("#day-date").addEventListener("change", (e) => setLogDate(e.target.value));
$("#day-prev").addEventListener("click", () => setLogDate(addDays(logState.date, -1)));
$("#day-next").addEventListener("click", () => setLogDate(addDays(logState.date, 1)));

dayForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const w = parseFloat(dayForm.weight.value);
  updateDay(logState.date, (x) => {
    x.weightKg = Number.isFinite(w) && w > 0 ? fromDisplay(w) : null;
    x.workout = dayForm.workout.value || null;
  });
  renderLog();
  $("#day-saved").textContent = `Saved ✓ ${prettyDate(logState.date)}`;
});

$("#meal-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  const calories = parseInt(f.calories.value, 10);
  if (!Number.isFinite(calories) || calories < 0) return;
  const protein = f.protein.value === "" ? null : Math.max(0, parseInt(f.protein.value, 10) || 0);
  const name = f.name.value.trim() || defaultMealName();
  updateDay(logState.date, (x) => x.meals.push({ id: uid(), name, calories, protein }));
  f.reset();
  renderLog();
  f.calories.focus();
});
function defaultMealName() {
  const h = new Date().getHours();
  return h < 11 ? "Breakfast" : h < 15 ? "Lunch" : h < 21 ? "Dinner" : "Snack";
}
// Saved ("starred") meals + recent meals for one-tap logging.
const getFoods = () => store.get(KEYS.foods, []);
const foodKey = (m) => `${String(m.name).trim().toLowerCase()}|${Number(m.calories)}|${m.protein ?? ""}`;
let quickList = [];
function quickMeals() {
  const favs = getFoods();
  const favKeys = new Set(favs.map(foodKey));
  const since = addDays(todayIso(), -30);
  const counts = new Map();
  for (const e of [...getLog()].reverse()) {
    if (e.date < since) break;
    for (const m of e.meals) {
      const k = foodKey(m);
      if (favKeys.has(k)) continue;
      const c = counts.get(k);
      if (c) c.n++; else counts.set(k, { m, n: 1, last: e.date });
    }
  }
  const recents = [...counts.values()].sort((a, b) => b.n - a.n || b.last.localeCompare(a.last)).slice(0, Math.max(3, 8 - favs.length)).map((x) => x.m);
  return { favs, recents };
}
function addMeal(m, date = logState.date) {
  updateDay(date, (x) => x.meals.push({ id: uid(), name: m.name, calories: Number(m.calories), protein: m.protein ?? null }));
}

$("#meal-list").addEventListener("click", (e) => {
  const del = e.target.closest("[data-del-meal]");
  const star = e.target.closest("[data-star]");
  const day = getLog().find((x) => x.date === logState.date);
  if (del) {
    const meal = day?.meals.find((m) => m.id === del.dataset.delMeal);
    const snap = snapshotData();
    updateDay(logState.date, (x) => (x.meals = x.meals.filter((m) => m.id !== del.dataset.delMeal)));
    renderLog();
    showToast(`Deleted ${meal?.name || "meal"}`, snap);
  }
  if (star) {
    const meal = day?.meals.find((m) => m.id === star.dataset.star);
    if (!meal) return;
    const foods = getFoods();
    const k = foodKey(meal);
    const i = foods.findIndex((f) => foodKey(f) === k);
    if (i >= 0) foods.splice(i, 1); else foods.unshift({ name: meal.name, calories: Number(meal.calories), protein: meal.protein ?? null });
    store.set(KEYS.foods, foods);
    renderLog();
    showToast(i >= 0 ? `Removed ${meal.name} from saved meals` : `Saved ${meal.name}. Tap it below to add it any day.`);
  }
});

$("#quick-meals").addEventListener("click", (e) => {
  const q = e.target.closest("[data-quick]");
  const copy = e.target.closest("#copy-yesterday");
  if (q) {
    const m = quickList[Number(q.dataset.quick)];
    if (!m) return;
    const snap = snapshotData();
    addMeal(m);
    renderLog();
    showToast(`Added ${m.name}`, snap);
  }
  if (copy) {
    const prev = getLog().find((x) => x.date === addDays(logState.date, -1));
    if (!prev?.meals.length) return;
    const snap = snapshotData();
    prev.meals.forEach((m) => addMeal(m));
    renderLog();
    showToast(`Copied ${prev.meals.length} meal${prev.meals.length > 1 ? "s" : ""} from ${prettyDate(prev.date)}`, snap);
  }
});

function renderQuickMeals() {
  const { favs, recents } = quickMeals();
  quickList = [...favs, ...recents];
  const chip = (m, i, fav) => `<button type="button" class="chip ${fav ? "fav" : ""}" data-quick="${i}" title="Add ${esc(m.name)}">${fav ? "★ " : ""}${esc(m.name)} · ${Number(m.calories).toLocaleString()}${m.protein != null ? ` · ${m.protein}g` : ""}</button>`;
  const prev = getLog().find((x) => x.date === addDays(logState.date, -1));
  const today = getLog().find((x) => x.date === logState.date);
  $("#quick-meals").innerHTML =
    (prev?.meals.length && !today?.meals.length ? `<button type="button" class="btn ghost small copy-btn" id="copy-yesterday">↺ Copy ${prettyDate(prev.date)}'s meals (${prev.meals.length})</button>` : "") +
    (quickList.length ? `<div class="chips-label">Tap to add${favs.length ? "" : " · ☆ a meal to save it"}</div><div class="chips">${favs.map((m, i) => chip(m, i, true)).join("")}${recents.map((m, i) => chip(m, favs.length + i, false)).join("")}</div>` : "");
}

function renderMeals() {
  const e = getLog().find((x) => x.date === logState.date);
  const meals = e?.meals || [];
  const eaten = meals.reduce((s, m) => s + (Number(m.calories) || 0), 0);
  const protein = meals.reduce((s, m) => s + (Number(m.protein) || 0), 0);
  const target = currentTarget();
  const pGoal = proteinGoal();
  const meter = (label, val, goal, unit) => {
    if (!goal) return `<div class="meter"><div class="meter-top"><span>${label}</span><b>${val.toLocaleString()}${unit}</b></div></div>`;
    const left = goal - val;
    const over = left < 0;
    return `<div class="meter"><div class="meter-top"><span>${label}: <b>${val.toLocaleString()}</b> / ${goal.toLocaleString()}${unit}</span><span class="${over ? "" : "muted"}">${over ? `${(-left).toLocaleString()}${unit} over` : `${left.toLocaleString()}${unit} left`}</span></div>
      <div class="meter-bar ${over && label === "Calories" ? "over" : ""}"><div style="width:${Math.min(100, (val / goal) * 100)}%"></div></div></div>`;
  };
  $("#meal-summary").innerHTML =
    meter("Calories", eaten, target, "") + meter("Protein", protein, pGoal, " g") +
    (target ? "" : `<p class="muted small">Build a plan to see your daily targets here.</p>`);
  const favKeys = new Set(getFoods().map(foodKey));
  $("#meal-list").innerHTML = meals.length
    ? meals.map((m) => {
        const on = favKeys.has(foodKey(m));
        return `<li><button class="star ${on ? "on" : ""}" data-star="${esc(m.id)}" title="${on ? "Remove from saved meals" : "Save this meal"}" aria-label="${on ? "Unsave" : "Save"} ${esc(m.name)}">${on ? "★" : "☆"}</button><span class="m-name">${esc(m.name)}</span><span class="m-num">${Number(m.calories).toLocaleString()} kcal${m.protein != null ? ` · ${m.protein} g` : ""}</span><button class="x" data-del-meal="${esc(m.id)}" aria-label="Delete ${esc(m.name)}">✕</button></li>`;
      }).join("")
    : `<li class="empty">No meals logged for ${prettyDate(logState.date)}.</li>`;
  renderQuickMeals();
}

// ---------- Weekly summary (weeks start on Monday) ----------
const weekState = { offset: 0 };
const weekStartOf = (s) => { const d = parseIso(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return isoOf(d); };
function loggedStreak(log) {
  const days = new Set(log.map((e) => e.date));
  let d = days.has(todayIso()) ? todayIso() : addDays(todayIso(), -1);
  let n = 0;
  while (days.has(d)) { n++; d = addDays(d, -1); }
  return n;
}
function renderWeek(log) {
  const start = addDays(weekStartOf(todayIso()), 7 * weekState.offset);
  const end = addDays(start, 6);
  const inWeek = (e, s, t) => e.date >= s && e.date <= t;
  const wk = log.filter((e) => inWeek(e, start, end));
  const prevWk = log.filter((e) => inWeek(e, addDays(start, -7), addDays(start, -1)));
  const calDays = wk.filter((e) => dayCalories(e) != null);
  const avgCal = calDays.length ? Math.round(calDays.reduce((s, e) => s + dayCalories(e), 0) / calDays.length) : null;
  const pDays = wk.map(dayProtein).filter((p) => p != null);
  const avgP = pDays.length ? Math.round(pDays.reduce((a, b) => a + b, 0) / pDays.length) : null;
  const avgW = (arr) => { const w = arr.filter((e) => e.weightKg != null); return w.length ? w.reduce((s, e) => s + e.weightKg, 0) / w.length : null; };
  const wNow = avgW(wk), wPrev = avgW(prevWk);
  const wChange = wNow != null && wPrev != null ? wNow - wPrev : null;
  const workouts = wk.filter((e) => e.workout === "done" || e.workout === "partial" || e.workout === "cardio").length;
  const planned = getPlan() ? workoutDays(getPlan()).length : null;
  const target = currentTarget(), pGoal = proteinGoal();
  const elapsed = weekState.offset === 0 ? Math.min(7, daysBetween(start, todayIso()) + 1) : 7;
  const streak = loggedStreak(log);
  const label = weekState.offset === 0 ? "This week" : weekState.offset === -1 ? "Last week" : "Week";
  $("#week-card").innerHTML = `
    <div class="week-head"><h2>${label}</h2>
      <div class="week-nav"><span>${shortDate(start)} – ${shortDate(end)}</span>
        <button type="button" class="icon-btn" id="week-prev" aria-label="Previous week">‹</button>
        <button type="button" class="icon-btn" id="week-next" aria-label="Next week" ${weekState.offset >= 0 ? "disabled" : ""}>›</button></div></div>
    <div class="stat-grid">
      <div class="stat"><div class="v">${wk.length}/${elapsed}</div><div class="k">Days logged</div></div>
      <div class="stat"><div class="v">${avgCal != null ? avgCal.toLocaleString() : "—"}</div><div class="k">Avg calories${target && avgCal != null ? ` (${avgCal - target > 0 ? "+" : ""}${(avgCal - target).toLocaleString()} vs target)` : ""}</div></div>
      <div class="stat"><div class="v">${avgP != null ? `${avgP} g` : "—"}</div><div class="k">Avg protein${pGoal ? ` (goal ${pGoal} g)` : ""}</div></div>
      <div class="stat"><div class="v">${workouts}${planned ? `/${planned}` : ""}</div><div class="k">Workouts</div></div>
      <div class="stat"><div class="v">${wChange != null ? `${wChange > 0 ? "+" : wChange < 0 ? "−" : ""}${Math.abs(toDisplay(wChange)).toFixed(1)} ${wUnit()}` : "—"}</div><div class="k">Avg weight vs week before</div></div>
    </div>
    ${weekState.offset === 0 ? `<div class="streak">${streak ? `🔥 <b>${streak}-day</b> logging streak${streak >= 7 ? ". Keep it going!" : ""}` : "Log something today to start a streak."}</div>` : ""}`;
  $("#week-prev").addEventListener("click", () => { weekState.offset--; renderWeek(getLog()); });
  $("#week-next").addEventListener("click", () => { if (weekState.offset < 0) { weekState.offset++; renderWeek(getLog()); } });
}

function renderStats(log) {
  const weights = log.filter((x) => x.weightKg != null);
  const recent = log.filter((x) => x.date > addDays(todayIso(), -7) && dayCalories(x) != null);
  const avgCal = recent.length ? Math.round(recent.reduce((s, x) => s + dayCalories(x), 0) / recent.length) : null;
  const change = weights.length > 1 ? weights.at(-1).weightKg - weights[0].weightKg : null;
  const last7 = weights.filter((x) => x.date > addDays(weights.at(-1)?.date || todayIso(), -7));
  const avg7 = last7.length ? last7.reduce((s, x) => s + x.weightKg, 0) / last7.length : null;
  const workouts = log.filter((x) => x.workout).length;
  const target = currentTarget();
  const changeStr = change == null ? "—" : `${change > 0 ? "+" : change < 0 ? "−" : ""}${Math.abs(toDisplay(change)).toFixed(1)} ${wUnit()}`;
  $("#track-stats").innerHTML = `
    <div class="stat"><div class="v">${weights.length ? fmtBody(weights.at(-1).weightKg) : "—"}</div><div class="k">Latest weight</div></div>
    <div class="stat"><div class="v">${avg7 != null ? fmtBody(avg7) : "—"}</div><div class="k">7-day average</div></div>
    <div class="stat"><div class="v">${changeStr}</div><div class="k">Change since first entry</div></div>
    <div class="stat"><div class="v">${avgCal != null ? avgCal.toLocaleString() : "—"}</div><div class="k">Avg calories, last 7 days${target ? ` (target ${target.toLocaleString()})` : ""}</div></div>
    <div class="stat"><div class="v">${workouts}</div><div class="k">Workouts logged</div></div>`;
}

// Weight chart: daily weigh-ins (dots) + 7-day rolling average (line), x = real dates.
function weightChart(points) {
  const W = 600, H = 200, L = 44, R = 12, T = 12, B = 26;
  const vals = points.map((p) => toDisplay(p.weightKg));
  const avg = points.map((p) => {
    const win = points.filter((q) => q.date <= p.date && q.date > addDays(p.date, -7));
    return toDisplay(win.reduce((s, q) => s + q.weightKg, 0) / win.length);
  });
  const all = vals.concat(avg);
  const min = Math.min(...all), max = Math.max(...all);
  const pad = Math.max(0.5, (max - min) * 0.15);
  const lo = min - pad, hi = max + pad;
  const span = Math.max(1, daysBetween(points[0].date, points.at(-1).date));
  const x = (p) => L + (daysBetween(points[0].date, p.date) / span) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const path = (arr) => arr.map((v, i) => `${i ? "L" : "M"}${x(points[i]).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const ticks = [hi - pad, (hi + lo) / 2, lo + pad];
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Weight trend with 7-day average">
    ${ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)" /><text x="${L - 6}" y="${y(t) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${t.toFixed(1)}</text>`).join("")}
    <path d="${path(vals)}" fill="none" stroke="var(--muted)" stroke-opacity=".35" stroke-width="1.2" />
    ${vals.map((v, i) => `<circle cx="${x(points[i])}" cy="${y(v)}" r="3" fill="var(--muted)" fill-opacity=".6"><title>${esc(points[i].date)}: ${v.toFixed(1)} ${wUnit()}</title></circle>`).join("")}
    <path d="${path(avg)}" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
    <text x="${L}" y="${H - 6}" font-size="11" fill="var(--muted)">${shortDate(points[0].date)}</text>
    <text x="${W - R}" y="${H - 6}" font-size="11" fill="var(--muted)" text-anchor="end">${shortDate(points.at(-1).date)}</text>
  </svg>
  <div class="legend"><span><i style="background:var(--muted);opacity:.6"></i>Daily weigh-ins</span><span><i style="background:var(--accent)"></i>7-day average</span></div>`;
}

// ---------- Adaptive target ----------
// Uses the last 28 days: average calories eaten vs. how fast weight actually
// changed (least-squares slope). If you ate X and gained/lost Y kg/day,
// real maintenance ≈ X − Y × 7700.
function adaptiveEstimate(log) {
  const plan = getPlan();
  const profile = store.get(KEYS.profile, null);
  if (!plan || !profile) return { status: "noplan" };
  if (!log.length) return { status: "need", weighIns: 0, span: 0, calDays: 0 };
  const end = log.at(-1).date;
  const start = addDays(end, -27);
  const win = log.filter((e) => e.date >= start);
  const ws = win.filter((e) => e.weightKg != null);
  const cs = win.filter((e) => dayCalories(e) != null);
  const span = ws.length > 1 ? daysBetween(ws[0].date, ws.at(-1).date) : 0;
  if (ws.length < 6 || span < 14 || cs.length < 10) return { status: "need", weighIns: ws.length, span, calDays: cs.length };

  const xs = ws.map((e) => daysBetween(start, e.date));
  const ys = ws.map((e) => e.weightKg);
  const mx = xs.reduce((a, b) => a + b) / xs.length;
  const my = ys.reduce((a, b) => a + b) / ys.length;
  const slope = xs.reduce((s, xv, i) => s + (xv - mx) * (ys[i] - my), 0) / xs.reduce((s, xv) => s + (xv - mx) ** 2, 0); // kg/day
  const avgIntake = cs.reduce((s, e) => s + dayCalories(e), 0) / cs.length;
  const maintenance = Math.round((avgIntake - slope * KCAL_PER_KG) / 10) * 10;

  const adjust = FitCalc.GOALS[profile.goal]?.adjust ?? 0;
  const floor = FitCalc.MIN_CALORIES[profile.sex] ?? 1200;
  let target = Math.round((maintenance + adjust) / 10) * 10;
  const floored = target < floor;
  if (floored) target = floor;
  return {
    status: "ok", maintenance, target, floored, floor,
    avgIntake: Math.round(avgIntake), weeklyKg: slope * 7, formula: plan.nutrition.tdee,
    plausible: maintenance >= 1200 && maintenance <= 5000, goal: profile.goal,
    weighIns: ws.length, span, calDays: cs.length,
  };
}

function renderAdaptive(log) {
  const est = adaptiveEstimate(log);
  const box = $("#adaptive");
  if (est.status === "noplan") { box.innerHTML = ""; return; }
  if (est.status === "need") {
    box.innerHTML = `<div class="note"><b>📈 Smart calorie target</b><br>
      After about 2 weeks of logging, FitTrack can work out your <i>real</i> maintenance calories from how your weight actually changes, and adjust your target.
      <br><span class="small muted">Needs 6+ weigh-ins over 14+ days and 10+ days with meals logged (last 4 weeks). You have: ${est.weighIns} weigh-ins over ${est.span} days, ${est.calDays} days of meals.</span></div>`;
    return;
  }
  const dir = est.weeklyKg >= 0 ? "+" : "−";
  const wk = `${dir}${Math.abs(toDisplay(est.weeklyKg)).toFixed(1)} ${wUnit()}/week`;
  if (!est.plausible) {
    box.innerHTML = `<div class="warning">📈 The numbers don't add up yet (estimated maintenance ${est.maintenance.toLocaleString()} kcal), usually because some meals or days weren't logged. Keep logging everything you eat and check back.</div>`;
    return;
  }
  const current = currentTarget();
  const goalWord = est.goal === "maintain" ? "maintenance" : est.goal;
  box.innerHTML = `<div class="note"><b>📈 Smart calorie target</b><br>
    Over the last ${est.span} days you averaged <b>${est.avgIntake.toLocaleString()} kcal/day</b> and your weight trend was <b>${wk}</b>.
    That puts your real maintenance at about <b>${est.maintenance.toLocaleString()} kcal</b> (the formula guessed ${est.formula.toLocaleString()}).
    <br>Suggested ${goalWord} target: <b>${est.target.toLocaleString()} kcal/day</b>${est.target === current ? " (already your target)" : ""}.
    ${est.floored ? `<br><span class="small">Raised to the ${est.floor.toLocaleString()} kcal minimum. Going lower should only be done with a doctor or dietitian.</span>` : ""}
    ${Math.abs(est.maintenance - est.formula) > 800 ? `<br><span class="small">That's a big gap from the formula. Double-check that you're logging every meal.</span>` : ""}
    ${est.target !== current ? `<div style="margin-top:.6rem"><button class="btn primary small" id="apply-adaptive" style="width:auto">Use ${est.target.toLocaleString()} as my target</button></div>` : ""}
  </div>`;
  const btn = $("#apply-adaptive");
  if (btn) btn.addEventListener("click", () => {
    store.set(KEYS.override, { targetCalories: est.target, maintenance: est.maintenance, setOn: todayIso() });
    renderAll();
  });
}

function renderHistory(log) {
  const target = currentTarget();
  const lifts = store.get(KEYS.lifts, {});
  $("#log-table").innerHTML = log.length
    ? `<table><thead><tr><th>Date</th><th>Weight</th><th>Calories</th><th>Protein</th><th>Workout</th><th></th></tr></thead><tbody>
       ${[...log].reverse().map((x) => {
         const cal = dayCalories(x);
         const diff = target && cal != null ? cal - target : null;
         const diffStr = diff == null ? "" : ` <span class="muted small">(${diff > 0 ? "+" : ""}${diff})</span>`;
         const p = dayProtein(x);
         const lifted = lifts[x.date] ? " 🏋️" : "";
         return `<tr class="${x.date === logState.date ? "selected" : ""}"><td>${shortDate(x.date)}</td><td>${fmtBody(x.weightKg)}</td><td>${cal != null ? cal.toLocaleString() : "—"}${diffStr}</td><td>${p != null ? `${p} g` : "—"}</td><td>${(WORKOUT_LABELS[x.workout] || "—") + lifted}</td>
           <td class="row-actions"><button data-edit="${x.date}" title="Edit this day" aria-label="Edit ${x.date}">✏️</button><button data-del="${x.date}" title="Delete this day" aria-label="Delete ${x.date}">🗑️</button></td></tr>`;
       }).join("")}
       </tbody></table>`
    : `<p class="muted small">No entries yet. Log your weight or a meal to get started.</p>`;
}
$("#log-table").addEventListener("click", (e) => {
  const edit = e.target.closest("[data-edit]");
  const del = e.target.closest("[data-del]");
  if (edit) {
    setLogDate(edit.dataset.edit);
    $("#day-form").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  if (del) {
    const date = del.dataset.del;
    const snap = snapshotData();
    const log = getLog().filter((x) => x.date !== date);
    saveLog(log);
    const lifts = store.get(KEYS.lifts, {});
    if (lifts[date]) { delete lifts[date]; store.set(KEYS.lifts, lifts); }
    renderLog();
    showToast(`Deleted ${prettyDate(date)}`, snap);
  }
});

function renderLog() {
  const log = getLog();
  loadDayForm();
  renderMeals();
  renderWeek(log);
  renderStats(log);
  const weights = log.filter((x) => x.weightKg != null);
  $("#weight-chart").innerHTML = weights.length > 1 ? weightChart(weights) : `<p class="muted small">Log your weight on two or more days to see your trend.</p>`;
  renderAdaptive(log);
  renderHistory(log);
}

// ---------- Backup / restore ----------
$("#export-btn").addEventListener("click", () => {
  const data = {};
  for (const [name, key] of Object.entries(KEYS)) data[name] = store.get(key, null);
  const payload = { app: "fittrack", version: 2, exportedAt: new Date().toISOString(), data };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `fittrack-backup-${todayIso()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  $("#backup-msg").textContent = "Backup downloaded ✓ Keep it somewhere safe (Files, iCloud Drive, Google Drive…).";
});

$("#import-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const msg = $("#backup-msg");
  try {
    const payload = JSON.parse(await file.text());
    const d = payload?.data;
    if (payload?.app !== "fittrack" || !d || (d.log != null && !Array.isArray(d.log))) throw new Error("not a FitTrack backup");
    const days = d.log?.length || 0;
    const sessions = d.lifts ? Object.keys(d.lifts).length : 0;
    const when = payload.exportedAt ? new Date(payload.exportedAt).toLocaleDateString() : "an unknown date";
    if (!confirm(`Replace ALL FitTrack data on this device with the backup from ${when}?\n\n${days} logged days, ${sessions} workouts${d.plan ? ", plus your plan" : ""}.`)) return;
    for (const [name, key] of Object.entries(KEYS)) store.set(key, d[name] ?? null);
    location.reload();
  } catch (err) {
    msg.textContent = "Couldn't restore: that file isn't a FitTrack backup. Pick a file named fittrack-backup-….json.";
  }
});

$("#clear-log").addEventListener("click", () => {
  if (!getLog().length && !Object.keys(store.get(KEYS.lifts, {})).length) return;
  if (!confirm("Clear your whole log (weights, meals, workouts and lift history)? Your plan and saved meals are kept. You can undo for a few seconds.")) return;
  const snap = snapshotData();
  store.set(KEYS.log, []);
  store.set(KEYS.lifts, {});
  renderAll();
  showToast("Log cleared", snap);
});

// ---------- Install as an app (PWA) ----------
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
let installPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
  $("#install-btn").classList.remove("hidden");
});
$("#install-btn").addEventListener("click", async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  $("#install-btn").classList.add("hidden");
});
window.addEventListener("appinstalled", () => $("#install-btn").classList.add("hidden"));

// ---------- Start ----------
function renderAll() {
  renderResults();
  if ($("#tab-workout").classList.contains("active")) renderWorkout();
  if ($("#tab-track").classList.contains("active")) renderLog();
}
applyTheme();
applyUnits();
renderResults();
showTab(settings.tab || (getPlan() ? "track" : "plan"));
