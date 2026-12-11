(function () {
// ---------------------------------------------------------------------------
// exercisePlans.js - builds a weekly workout plan.
//
// The plan depends on:
//   goal       cut / maintain / bulk    (changes reps, rest and cardio)
//   experience beginner / intermediate  (changes the split and volume)
//   days       3, 4 or 5 training days per week
//
// The design is: one library of workout days + per-goal "prescriptions",
// combined at request time. That keeps the data small instead of
// hand-writing 2 x 3 x 3 = 18 separate plans.
// ---------------------------------------------------------------------------

// Sets/reps/rest/cardio per goal.
//  cut:      moderate reps, short rest, more cardio  (keep muscle, burn more)
//  maintain: balanced
//  bulk:     lower reps, heavier weight, longer rest, minimal cardio
const PRESCRIPTIONS = {
  cut: {
    sets: 3, reps: "10-12", rest: "60 sec",
    cardio: "25-30 min moderate cardio (incline walk, bike, or elliptical) after lifting",
    restDay: "Active recovery: 8,000-10,000 steps or a 30-45 min easy walk",
    focus: "Keep lifting heavy enough to hold on to muscle while in a calorie deficit. Cardio adds to the deficit.",
  },
  maintain: {
    sets: 3, reps: "8-12", rest: "90 sec",
    cardio: "15-20 min cardio of your choice, or a sport you enjoy",
    restDay: "Rest or light activity (walk, yoga, stretching)",
    focus: "Balanced strength and conditioning for overall health and fitness.",
  },
  bulk: {
    sets: 4, reps: "6-10", rest: "2-3 min",
    cardio: "Optional: 10 min easy cardio to warm up (keep it light to save energy for growth)",
    restDay: "Full rest. Recovery is when muscle is built.",
    focus: "Progressive overload: add a little weight or one rep each week. Eat at your surplus every day.",
  },
};

// Workout-day library. Each exercise is [name, alternative for home/no equipment].
const DAYS = {
  fullA: {
    title: "Full Body A",
    exercises: [
      ["Barbell Back Squat", "Goblet Squat"],
      ["Bench Press", "Push-ups"],
      ["Bent-over Barbell Row", "Dumbbell Row"],
      ["Overhead Press", "Pike Push-ups"],
      ["Plank (sec)", "Plank (sec)"],
    ],
  },
  fullB: {
    title: "Full Body B",
    exercises: [
      ["Romanian Deadlift", "Single-leg RDL"],
      ["Incline Dumbbell Press", "Decline Push-ups"],
      ["Lat Pulldown", "Band Pulldown / Pull-ups"],
      ["Walking Lunges", "Reverse Lunges"],
      ["Dead Bug", "Dead Bug"],
    ],
  },
  fullC: {
    title: "Full Body C",
    exercises: [
      ["Leg Press", "Bulgarian Split Squat"],
      ["Dumbbell Shoulder Press", "Pike Push-ups"],
      ["Seated Cable Row", "Inverted Row"],
      ["Dumbbell Bench Press", "Push-ups"],
      ["Hanging Knee Raise", "Lying Leg Raise"],
    ],
  },
  upper: {
    title: "Upper Body",
    exercises: [
      ["Bench Press", "Push-ups"],
      ["Bent-over Barbell Row", "Dumbbell Row"],
      ["Overhead Press", "Pike Push-ups"],
      ["Lat Pulldown", "Pull-ups / Band Pulldown"],
      ["Dumbbell Curl", "Band Curl"],
      ["Triceps Pushdown", "Bench Dips"],
    ],
  },
  lower: {
    title: "Lower Body",
    exercises: [
      ["Barbell Back Squat", "Goblet Squat"],
      ["Romanian Deadlift", "Single-leg RDL"],
      ["Walking Lunges", "Reverse Lunges"],
      ["Leg Curl", "Glute Bridge"],
      ["Standing Calf Raise", "Single-leg Calf Raise"],
      ["Plank (sec)", "Plank (sec)"],
    ],
  },
  push: {
    title: "Push (Chest / Shoulders / Triceps)",
    exercises: [
      ["Bench Press", "Push-ups"],
      ["Overhead Press", "Pike Push-ups"],
      ["Incline Dumbbell Press", "Decline Push-ups"],
      ["Lateral Raise", "Band Lateral Raise"],
      ["Triceps Pushdown", "Bench Dips"],
    ],
  },
  pull: {
    title: "Pull (Back / Biceps)",
    exercises: [
      ["Deadlift", "Single-leg RDL"],
      ["Pull-ups / Lat Pulldown", "Band Pulldown"],
      ["Seated Cable Row", "Inverted Row"],
      ["Face Pull", "Band Pull-apart"],
      ["Barbell Curl", "Band Curl"],
    ],
  },
  legs: {
    title: "Legs & Core",
    exercises: [
      ["Barbell Back Squat", "Goblet Squat"],
      ["Leg Press", "Bulgarian Split Squat"],
      ["Leg Curl", "Glute Bridge"],
      ["Standing Calf Raise", "Single-leg Calf Raise"],
      ["Hanging Knee Raise", "Lying Leg Raise"],
    ],
  },
  conditioning: {
    title: "Conditioning & Core",
    exercises: [
      ["Kettlebell Swing", "Jump Squats"],
      ["Rowing Machine (intervals)", "Burpees"],
      ["Farmer's Carry (sec)", "Mountain Climbers (sec)"],
      ["Russian Twist", "Russian Twist"],
      ["Plank (sec)", "Plank (sec)"],
    ],
  },
};

// Which workout days go into the week. Beginners use full-body routines
// (they practice each lift more often); intermediates use splits.
const SPLITS = {
  beginner: {
    3: ["fullA", "fullB", "fullC"],
    4: ["fullA", "fullB", "fullC", "conditioning"],
    5: ["fullA", "fullB", "conditioning", "fullC", "fullA"],
  },
  intermediate: {
    3: ["push", "pull", "legs"],
    4: ["upper", "lower", "upper", "lower"],
    5: ["push", "pull", "legs", "upper", "lower"],
  },
};

// Where training days fall in the week, so rest days are spread out.
const SCHEDULE = {
  3: ["Mon", "Wed", "Fri"],
  4: ["Mon", "Tue", "Thu", "Fri"],
  5: ["Mon", "Tue", "Wed", "Fri", "Sat"],
};
const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function validatePlanInput({ goal, experience, days }) {
  const errors = [];
  if (!PRESCRIPTIONS[goal]) errors.push("goal must be 'cut', 'maintain' or 'bulk'");
  if (!SPLITS[experience]) errors.push("experience must be 'beginner' or 'intermediate'");
  if (![3, 4, 5].includes(Number(days))) errors.push("days must be 3, 4 or 5");
  return errors;
}

function buildPlan({ goal, experience, days, equipment = "gym" }) {
  const rx = PRESCRIPTIONS[goal];
  const split = SPLITS[experience][Number(days)];
  const trainingDays = SCHEDULE[Number(days)];
  const useHome = equipment === "home";

  let i = 0;
  const week = WEEK.map((dayName) => {
    if (!trainingDays.includes(dayName)) {
      return { day: dayName, type: "rest", title: "Rest / Recovery", note: rx.restDay };
    }
    const template = DAYS[split[i++]];
    const isConditioning = template === DAYS.conditioning;
    return {
      day: dayName,
      type: "workout",
      title: template.title,
      exercises: template.exercises.map(([gym, home]) => {
        const name = useHome ? home : gym;
        const timed = name.includes("(sec)");
        return {
          name: name.replace(" (sec)", ""),
          sets: rx.sets,
          reps: timed ? "30-45 sec" : isConditioning ? "30 sec on / 30 sec off" : rx.reps,
          rest: isConditioning ? "30 sec" : rx.rest,
        };
      }),
      cardio: rx.cardio,
    };
  });

  return {
    summary: `${days}-day ${experience} plan for a ${goal === "maintain" ? "maintenance" : goal} phase`,
    focus: rx.focus,
    warmup: "5 min light cardio + 2 light warm-up sets of your first exercise",
    week,
    tips: [
      "Leave 1-2 reps 'in the tank' on most sets; stop before your form breaks down.",
      "Track your weights. Try to beat last week by a rep or a little weight.",
      "Aim for 7-9 hours of sleep. Recovery drives results.",
      "New to lifting or have an injury? Check with a doctor or certified trainer first.",
    ],
  };
}

const __exports = { buildPlan, validatePlanInput, PRESCRIPTIONS, SPLITS };
if (typeof module !== "undefined") module.exports = __exports;
else window.FitPlans = __exports;
})();
