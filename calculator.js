(function () {
// ---------------------------------------------------------------------------
// calculator.js - the "brains" of FitTrack.
//
// Turns height / weight / age / sex / activity / goal into:
//   - BMR  (Basal Metabolic Rate: calories burned at complete rest)
//   - TDEE (Total Daily Energy Expenditure: BMR x activity multiplier)
//   - a daily calorie target adjusted for the goal (cut / maintain / bulk)
//   - a macro split (protein / fat / carbs in grams)
//
// Formula: Mifflin-St Jeor (1990), the equation most dietitians use today.
//   men:   BMR = 10*kg + 6.25*cm - 5*age + 5
//   women: BMR = 10*kg + 6.25*cm - 5*age - 161
//
// Height and weight alone aren't enough for a reasonable estimate, so the app
// also asks for age, sex and activity level.
//
// Pure functions only (no I/O), so this file can be unit tested without
// starting the web server.
// ---------------------------------------------------------------------------

const ACTIVITY_MULTIPLIERS = {
  sedentary: { factor: 1.2, label: "Sedentary (desk job, little exercise)" },
  light: { factor: 1.375, label: "Lightly active (1-3 workouts/week)" },
  moderate: { factor: 1.55, label: "Moderately active (3-5 workouts/week)" },
  active: { factor: 1.725, label: "Very active (6-7 workouts/week)" },
  athlete: { factor: 1.9, label: "Athlete (2x/day or physical job)" },
};

// Calorie change per goal.
//  cut:  -500 kcal/day, about 1 lb (0.45 kg) of fat lost per week
//  bulk: +300 kcal/day, a "lean bulk" that limits fat gain
const GOALS = {
  cut: { adjust: -500, proteinPerKg: 2.0, label: "Cut (lose fat)" },
  maintain: { adjust: 0, proteinPerKg: 1.6, label: "Maintain" },
  bulk: { adjust: 300, proteinPerKg: 1.8, label: "Bulk (build muscle)" },
};

// Safety floor: general guidance is not to go below roughly these intakes
// without medical supervision. If a cut would go lower, the target is clamped
// and the user sees a warning.
const MIN_CALORIES = { male: 1500, female: 1200 };

const LB_PER_KG = 2.20462;
const CM_PER_IN = 2.54;

/** Convert inputs in either unit system to metric. */
function toMetric({ units, weight, heightCm, heightFt, heightIn }) {
  if (units === "imperial") {
    const totalIn = Number(heightFt || 0) * 12 + Number(heightIn || 0);
    return { kg: Number(weight) / LB_PER_KG, cm: totalIn * CM_PER_IN };
  }
  return { kg: Number(weight), cm: Number(heightCm) };
}

/** Validate raw input. Returns an array of error messages (empty = OK). */
function validate(input) {
  const errors = [];
  if (!["metric", "imperial"].includes(input.units)) errors.push("units must be 'metric' or 'imperial'");
  if (!["male", "female"].includes(input.sex)) errors.push("sex must be 'male' or 'female'");
  if (!ACTIVITY_MULTIPLIERS[input.activity]) errors.push("activity level is not recognized");
  if (!GOALS[input.goal]) errors.push("goal must be 'cut', 'maintain' or 'bulk'");

  const age = Number(input.age);
  if (!Number.isFinite(age) || age < 18 || age > 100) errors.push("age must be between 18 and 100");

  if (errors.length === 0) {
    const { kg, cm } = toMetric(input);
    if (!Number.isFinite(kg) || kg < 35 || kg > 300) errors.push("weight is out of range (35-300 kg / 77-660 lb)");
    if (!Number.isFinite(cm) || cm < 120 || cm > 230) errors.push("height is out of range (120-230 cm / 3'11\"-7'7\")");
  }
  return errors;
}

function bmr({ kg, cm, age, sex }) {
  const base = 10 * kg + 6.25 * cm - 5 * age;
  return sex === "male" ? base + 5 : base - 161;
}

function bmiCategory(bmi) {
  if (bmi < 18.5) return "Underweight";
  if (bmi < 25) return "Healthy range";
  if (bmi < 30) return "Overweight";
  return "Obese";
}

/** Main entry point: build the full nutrition recommendation. */
function calculate(input) {
  const { kg, cm } = toMetric(input);
  const age = Number(input.age);
  const goal = GOALS[input.goal];
  const activity = ACTIVITY_MULTIPLIERS[input.activity];
  const warnings = [];

  const bmrKcal = bmr({ kg, cm, age, sex: input.sex });
  const tdee = bmrKcal * activity.factor;

  let target = tdee + goal.adjust;
  const floor = MIN_CALORIES[input.sex];
  if (target < floor) {
    warnings.push(
      `Your calculated target was below ${floor} kcal/day, so it was raised to ${floor}. ` +
        "Going lower should only be done with a doctor or registered dietitian."
    );
    target = floor;
  }

  const bmi = kg / (cm / 100) ** 2;
  if (input.goal === "cut" && bmi < 18.5) {
    warnings.push("Your BMI is already in the underweight range. A cut isn't recommended; consider maintain or bulk and talk to a doctor.");
  }

  // Macros: protein first (g per kg bodyweight), fat 25% of calories, carbs fill the rest.
  // 1 g protein = 4 kcal, 1 g carbs = 4 kcal, 1 g fat = 9 kcal
  const proteinG = goal.proteinPerKg * kg;
  const fatG = (target * 0.25) / 9;
  const carbsG = Math.max(0, (target - proteinG * 4 - fatG * 9) / 4);

  const r = Math.round;
  return {
    inputs: {
      weightKg: +kg.toFixed(1),
      weightLb: +(kg * LB_PER_KG).toFixed(1),
      heightCm: +cm.toFixed(1),
      age,
      sex: input.sex,
      activity: activity.label,
      goal: goal.label,
    },
    bmi: { value: +bmi.toFixed(1), category: bmiCategory(bmi) },
    bmr: r(bmrKcal),
    tdee: r(tdee),
    targetCalories: r(target),
    adjustment: goal.adjust,
    macros: {
      proteinG: r(proteinG),
      fatG: r(fatG),
      carbsG: r(carbsG),
    },
    waterLiters: +(kg * 0.035).toFixed(1), // ~35 ml per kg is a common guideline
    expectedWeeklyChange:
      input.goal === "cut" ? "About -0.5 kg (-1 lb) per week" :
      input.goal === "bulk" ? "About +0.25 kg (+0.5 lb) per week" :
      "Weight stays about the same",
    warnings,
  };
}

const __exports = { calculate, validate, toMetric, bmr, ACTIVITY_MULTIPLIERS, GOALS, MIN_CALORIES };
if (typeof module !== "undefined") module.exports = __exports;
else window.FitCalc = __exports;
})();
