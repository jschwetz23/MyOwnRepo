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
  lifts: "fittrack.lifts", // { [date]: { day, title, exercises: { [name]: { weightKg, sets: [bool] } } } }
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
const settings = Object.assign({ units: null, theme: null, tab: null }, store.get(KEYS.settings, {}));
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
// WORKOUT TAB - log sets and weights
// =====================================================================
const workoutState = { date: todayIso(), dayIdx: null };

function workoutDays(plan) {
  return plan.workout.week.filter((d) => d.type === "workout");
}

// Most recent earlier session of this exercise that has something recorded.
function lastSession(name, beforeDate) {
  const lifts = store.get(KEYS.lifts, {});
  const dates = Object.keys(lifts).filter((d) => d < beforeDate).sort().reverse();
  for (const d of dates) {
    const r = lifts[d].exercises?.[name];
    if (r && (r.weightKg != null || r.sets?.some(Boolean))) return { date: d, ...r };
  }
  return null;
}
function bestWeight(name) {
  const lifts = store.get(KEYS.lifts, {});
  let best = null;
  for (const s of Object.values(lifts)) {
    const r = s.exercises?.[name];
    if (r?.weightKg != null && (best == null || r.weightKg > best)) best = r.weightKg;
  }
  return best;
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
  const lifts = store.get(KEYS.lifts, {});
  const saved = lifts[workoutState.date];

  if (workoutState.dayIdx == null) {
    let idx = saved ? days.findIndex((d) => d.title === saved.title && d.day === saved.day) : -1;
    if (idx < 0 && saved) idx = days.findIndex((d) => d.title === saved.title);
    if (idx < 0) idx = days.findIndex((d) => d.day === weekdayOf(workoutState.date));
    workoutState.dayIdx = idx; // -1 = rest day
  }

  side.innerHTML = `
    <h2>Workout</h2>
    <label class="field"><span class="lbl">Date</span><input type="date" id="wk-date" value="${workoutState.date}" /></label>
    <label class="field"><span class="lbl">Which workout?</span>
      <select id="wk-day">
        ${workoutState.dayIdx < 0 ? `<option value="-1" selected>Rest day (${weekdayOf(workoutState.date)})</option>` : ""}
        ${days.map((d, i) => `<option value="${i}" ${i === workoutState.dayIdx ? "selected" : ""}>${d.day} · ${esc(d.title)}</option>`).join("")}
      </select>
    </label>
    <p class="muted small">Tap a set when you finish it, and enter the weight you used. Everything saves automatically and shows up next time as "Last time".</p>
    <p class="saved-note small" id="wk-saved"></p>`;

  $("#wk-date").addEventListener("change", (e) => {
    if (!e.target.value) return;
    workoutState.date = e.target.value;
    workoutState.dayIdx = null;
    renderWorkout();
  });
  $("#wk-day").addEventListener("change", (e) => {
    workoutState.dayIdx = Number(e.target.value);
    renderWorkout();
  });

  if (workoutState.dayIdx < 0) {
    const restNote = plan.workout.week.find((d) => d.day === weekdayOf(workoutState.date))?.note || "";
    view.innerHTML = `<div class="card empty-state"><div class="big-emoji">😴</div><h2>${prettyDate(workoutState.date)} is a rest day</h2><p>${esc(restNote)}</p><p class="small">Training anyway? Pick a workout from the list.</p></div>`;
    return;
  }

  const d = days[workoutState.dayIdx];
  const rec = saved && saved.title === d.title ? saved.exercises : {};
  const exHtml = d.exercises
    .map((ex, i) => {
      const r = rec[ex.name] || {};
      const timed = /sec/.test(ex.reps) && !/on \//.test(ex.reps);
      const last = lastSession(ex.name, workoutState.date);
      const best = bestWeight(ex.name);
      const lastTxt = last
        ? `Last time (${shortDate(last.date)}): ${last.weightKg != null ? `<b>${fmtLift(last.weightKg)}</b> · ` : ""}${(last.sets || []).filter(Boolean).length}/${(last.sets || []).length || ex.sets} sets${best != null && last.weightKg != null && best > last.weightKg ? ` · best ${fmtLift(best)}` : ""}`
        : "First time logging this one.";
      const setsDone = r.sets || [];
      const allDone = setsDone.length === ex.sets && setsDone.every(Boolean);
      return `<div class="ex-card ${allDone ? "complete" : ""}" data-i="${i}">
        <div class="ex-head"><span class="ex-name">${esc(ex.name)}</span><span class="ex-target">${ex.sets} × ${esc(ex.reps)} · rest ${esc(ex.rest)}</span></div>
        <div class="ex-last">${lastTxt}</div>
        <div class="ex-row">
          ${timed ? "" : `<label class="ex-weight"><input type="number" class="w-in" min="0" step="0.5" inputmode="decimal" placeholder="${wUnit()}" value="${liftInputValue(r.weightKg)}" aria-label="Weight in ${wUnit()}" /></label>`}
          <div class="set-chips">
            ${Array.from({ length: ex.sets }, (_, s) => `<label class="set-chip"><input type="checkbox" class="s-in" ${setsDone[s] ? "checked" : ""} /><span>Set ${s + 1}</span></label>`).join("")}
          </div>
        </div>
      </div>`;
    })
    .join("");

  const totalSets = d.exercises.reduce((s, ex) => s + ex.sets, 0);
  const doneSets = d.exercises.reduce((s, ex) => s + (rec[ex.name]?.sets || []).filter(Boolean).length, 0);

  view.innerHTML = `
    <div class="card">
      <div class="card-head"><h2>${esc(d.title)}</h2><span class="muted small">${prettyDate(workoutState.date)}</span></div>
      <div class="workout-progress"><div style="width:${(doneSets / totalSets) * 100}%"></div></div>
      <p class="muted small" style="margin:0 0 1rem">${doneSets} of ${totalSets} sets done · Warm-up: ${esc(plan.workout.warmup)}</p>
      ${exHtml}
      <p class="cardio">🏃 ${esc(d.cardio)}</p>
    </div>`;

  // Auto-save on every change.
  $$("#workout-view input").forEach((inp) => inp.addEventListener("change", () => saveWorkout(d)));
}

function saveWorkout(d) {
  const lifts = store.get(KEYS.lifts, {});
  const exercises = {};
  let any = false, done = 0, total = 0;
  $$("#workout-view .ex-card").forEach((card) => {
    const ex = d.exercises[Number(card.dataset.i)];
    const wIn = $(".w-in", card);
    const raw = wIn ? parseFloat(wIn.value) : NaN;
    const weightKg = Number.isFinite(raw) && raw >= 0 ? fromDisplay(raw) : null;
    const sets = $$(".s-in", card).map((c) => c.checked);
    total += sets.length;
    done += sets.filter(Boolean).length;
    if (weightKg != null || sets.some(Boolean)) any = true;
    exercises[ex.name] = { weightKg, sets };
  });
  if (any) lifts[workoutState.date] = { day: d.day, title: d.title, exercises };
  else delete lifts[workoutState.date];
  store.set(KEYS.lifts, lifts);

  // Keep the Daily Log's workout status in sync.
  const status = done === 0 ? null : done === total ? "done" : "partial";
  updateDay(workoutState.date, (e) => {
    if (status) e.workout = status;
    else if (e.workout === "done" || e.workout === "partial") e.workout = null;
  });

  renderWorkout();
  const t = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  $("#wk-saved").textContent = `Saved ✓ ${t}${status ? ` · marked "${status === "done" ? "Completed" : "Partial"}" in your Log` : ""}`;
}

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
$("#meal-list").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-del-meal]");
  if (!btn) return;
  updateDay(logState.date, (x) => (x.meals = x.meals.filter((m) => m.id !== btn.dataset.delMeal)));
  renderLog();
});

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
  $("#meal-list").innerHTML = meals.length
    ? meals.map((m) => `<li><span class="m-name">${esc(m.name)}</span><span class="m-num">${Number(m.calories).toLocaleString()} kcal${m.protein != null ? ` · ${m.protein} g` : ""}</span><button class="x" data-del-meal="${esc(m.id)}" aria-label="Delete ${esc(m.name)}">✕</button></li>`).join("")
    : `<li class="empty">No meals logged for ${prettyDate(logState.date)}.</li>`;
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
    if (!confirm(`Delete everything logged on ${prettyDate(date)} (weight, meals and workout status)?`)) return;
    const log = getLog().filter((x) => x.date !== date);
    saveLog(log);
    const lifts = store.get(KEYS.lifts, {});
    if (lifts[date]) { delete lifts[date]; store.set(KEYS.lifts, lifts); }
    renderLog();
  }
});

function renderLog() {
  const log = getLog();
  loadDayForm();
  renderMeals();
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
  if (!confirm("Delete your whole log (weights, meals, workouts and lift history)? Your plan is kept.\n\nTip: download a backup first.")) return;
  store.set(KEYS.log, []);
  store.set(KEYS.lifts, {});
  store.set(KEYS.override, null);
  renderAll();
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
