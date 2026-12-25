const dayFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit"
});
const intervals = [1, 3, 7, 14, 30];

export function day(date = new Date()) {
  return dayFormat.format(date);
}

export function addDays(date, count) {
  const result = new Date(date + "T00:00:00Z");
  result.setUTCDate(result.getUTCDate() + count);
  return result.toISOString().slice(0, 10);
}

export function due(items, today = day()) {
  return items.filter(item => item.due_on <= today && item.result !== "pending")
    .sort((left, right) => left.due_on.localeCompare(right.due_on) ||
      Number(left.result !== "wrong") - Number(right.result !== "wrong"));
}

function normalize(value) {
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

function sameAnswer(actual, expected) {
  const first = normalize(actual);
  const second = normalize(expected);
  const number = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
  return first === second || (number.test(first) && number.test(second) && Number(first) === Number(second));
}

export function grade(item, answer) {
  if (item.kind === "written") return "pending";
  return item.answer.split("\n").some(expected => sameAnswer(answer, expected)) ? "correct" : "wrong";
}

export function submit(item, answer, today = day()) {
  const result = grade(item, answer);
  const attempt = { last_answer: answer, attempted_on: today, feedback: "" };
  if (result === "pending") return { ...attempt, result };
  return { ...attempt, ...schedule(item, result, today) };
}

export function schedule(item, result, today = day()) {
  const streak = result === "correct" ? Math.min(item.streak + 1, intervals.length) : 0;
  return { result, streak, due_on: addDays(today, streak ? intervals[streak - 1] : 1) };
}

export function samples(today = day()) {
  return [
    {
      id: "sample-math-order", subject: "数学", topic: "四则运算", kind: "fill",
      prompt: "计算 360 ÷ (12 + 6)。", choices: [], answer: "20",
      explanation: "先算括号里的 12 + 6 = 18，再算 360 ÷ 18 = 20。",
      mistake: "漏算括号里的加法。", sample: true, due_on: today
    },
    {
      id: "sample-chinese-word", subject: "语文", topic: "词语辨析", kind: "choice",
      prompt: "同学们在操场上为比赛加油，现场十分（　）。",
      choices: ["热情", "热闹", "热心"], answer: "2",
      explanation: "形容场面活跃、人多声音多，可以用「热闹」。",
      mistake: "把形容场面的词和形容人的词混在一起了。", sample: true, due_on: today
    },
    {
      id: "sample-math-average", subject: "数学", topic: "应用题", kind: "written",
      prompt: "三天分别读了 18 页、24 页和 30 页。平均每天读多少页？请写出算式和答案。",
      choices: [], answer: "(18 + 24 + 30) ÷ 3 = 24（页）",
      explanation: "先把三天的页数相加，再除以天数。批改时检查算式、答案和单位。",
      mistake: "漏把其中一天算进去。", sample: true, due_on: today
    },
    {
      id: "sample-chinese-reading", subject: "语文", topic: "阅读理解", kind: "written",
      prompt: "雨停后，小禾把阳台上的花盆往里挪了挪，又把积水倒掉。她说：「根也要透透气。」\n小禾为什么要倒掉积水？请结合短文回答。",
      choices: [], answer: "花盆积水太多会影响根透气，所以小禾倒掉积水。",
      explanation: "答出「积水会影响根透气」即可。可以用自己的话表达。",
      mistake: "只写了动作，没有解释原因。", sample: true, due_on: today
    }
  ];
}

export function withDefaults(item) {
  return {
    streak: 0, result: "new", revision: 0, attempted_on: null,
    last_answer: "", feedback: "", photo_path: null, ...item
  };
}
