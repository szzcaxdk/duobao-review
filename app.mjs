import { day, due, samples, schedule, submit } from "./study.mjs";
import { client, cloudStore, configured, demoStore, script } from "./db.mjs?v=practice-1";

const get = selector => document.querySelector(selector);
const content = get("#content");
const modal = get("#modal");
const demo = demoStore(samples());
const state = { store: demo, items: [], practices: [], run: null, user: null, subject: "全部", outcome: null, ready: false };
const types = { choice: "选择题", fill: "填空题", written: "解答题" };
const results = { new: "待复习", pending: "待批改", correct: "上次答对", wrong: "上次答错" };
const letters = ["A", "B", "C", "D", "E", "F"];
let routePhoto;
let photoSelection = 0;
let loadNumber = 0;
let ocrWorker;

function safe(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function currentPage() {
  return location.hash.slice(1).split("/");
}

function go(page, id) {
  location.hash = id ? page + "/" + id : page;
}

function notice(message, error = false) {
  const area = get("#notice");
  area.hidden = !message;
  area.textContent = message;
  area.dataset.error = String(error);
}

function message(error) {
  return error?.message || "操作失败，请检查网络后重试";
}

function button(label, action, style = "primary", id = "") {
  return `<button type="button" class="${style}" data-action="${action}" data-id="${safe(id)}">${label}</button>`;
}

function empty(text) {
  return `<div class="empty">${text}</div>`;
}

function tags(item) {
  return `<span class="tag ${item.subject === "数学" ? "math" : ""}">${safe(item.subject)}</span>
    <span class="tag secondary">${safe(types[item.kind])}</span>${item.sample ? '<span class="tag secondary">示例</span>' : ""}`;
}

function card(item, actions, book = false) {
  return `<article class="item ${book ? "book-item" : ""}"><div class="item-main">${tags(item)}
    <h3>${safe(item.prompt || "图片题")}</h3>
    <p>${item.topic ? safe(item.topic) + " · " : ""}${item.result === "pending" ? "等待家长批改" : "下次 " + safe(item.due_on)}</p>
    </div><div class="row-actions">${actions}</div></article>`;
}

function practiceCards(practice) {
  const cards = new Map(state.items.map(item => [item.id, item]));
  return practice.card_ids.map(id => cards.get(id)).filter(Boolean);
}

function practiceList() {
  const practices = [...state.practices].sort((left, right) => left.title.localeCompare(right.title, "zh-CN"));
  const items = practices.map(practice => {
    const count = practiceCards(practice).length;
    return `<article class="item book-item"><div class="item-main"><h3>${safe(practice.title)}</h3>
      <p>${count} 道题</p></div><div class="row-actions">
      ${button("开始练习", "start-practice", "primary", practice.id)}
      ${button("编辑", "edit-practice", "outline", practice.id)}</div></article>`;
  }).join("");
  return `<header class="section-head page-head"><div><h1>专项练习</h1>
    <p class="muted">把错题组在一起，随时重做。</p></div>${button("＋ 组练习", "new-practice")}</header>
    <div class="list">${items || empty("还没有专项练习。可以从错题本挑题组一份。")}</div>`;
}

function practiceEditor(practice) {
  if (!state.items.length) return panel("组练习", empty("请先在错题本录入至少一道错题。"), "practice");
  const selected = new Set(practice?.card_ids || []);
  const options = state.items.map(item => `<label><input type="checkbox" name="cards" value="${safe(item.id)}"
    ${selected.has(item.id) ? "checked" : ""}><span>${tags(item)} ${safe(item.prompt || "图片题")}</span></label>`).join("");
  return panel(practice ? "编辑练习" : "组练习", `<form id="practice-form" data-id="${safe(practice?.id)}">
    <label class="field">练习名称<input name="title" maxlength="60" required value="${safe(practice?.title)}" placeholder="如 四则运算复习"></label>
    <fieldset class="choose practice-list"><legend>选择错题</legend>${options}</fieldset>
    <p id="practice-selection" class="muted selection" role="status"></p>
    <div class="row-actions">${practice ? button("删除练习", "delete-practice", "danger", practice.id) : ""}
      <button type="submit" class="primary">保存练习</button></div>
    <p class="error form-error" role="alert" hidden></p></form>`, "practice");
}

function practiceSelection(form) {
  const selection = form.querySelectorAll("input[name=cards]:checked").length;
  get("#practice-selection").textContent = `已选 ${selection} 道，最多 100 道。`;
}

function currentPracticeCard(run) {
  return state.items.find(item => item.id === run.ids[run.index] && item.result !== "pending");
}

function practiceRunPage(run) {
  if (!run) return panel("专项练习", empty("请从练习列表重新开始。"), "practice");
  const outcome = run.outcome;
  if (!outcome) {
    while (run.index < run.ids.length && !currentPracticeCard(run)) run.index++;
  }
  if (run.index === run.ids.length) {
    const counts = run.results;
    return panel("练习已完成", `<p>${safe(run.title)}</p><p>已提交 ${counts.correct + counts.wrong + counts.pending} 道
      · 答对 ${counts.correct} 道 · 答错 ${counts.wrong} 道 · 待批改 ${counts.pending} 道</p>`, "practice");
  }
  const progress = `<p class="muted">${safe(run.title)} · 第 ${run.index + 1} / ${run.ids.length} 题</p>`;
  if (outcome) {
    const label = { correct: "答对了", wrong: "答错了", pending: "已交给家长批改" }[outcome.result];
    const finish = run.index + 1 >= run.ids.length;
    return panel(label, progress + reviewResult(outcome) + button(finish ? "查看结果" : "下一题 →", "advance-practice"), "practice");
  }
  const item = currentPracticeCard(run);
  return panel("专项练习", progress + question(item) + reviewForm(item), "practice");
}

function todayPage() {
  const today = day();
  const tasks = due(state.items, today);
  const completed = state.items.filter(item => item.attempted_on === today).length;
  const pending = state.items.filter(item => item.result === "pending").length;
  const label = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "long", day: "numeric", weekday: "long" }).format(new Date());
  return `<section class="hero">
    <div class="hero-copy"><p class="date">${label}</p><h1>今日复习</h1>
    <p>${tasks.length ? `今天有 ${tasks.length} 道错题可以重做。` : "今天的复习题已经做完了。"}</p>
    ${tasks.length ? button("开始复习 →", "review", "primary", tasks[0].id) : '<a class="button soft" href="#book">打开错题本</a>'}</div>
    <div class="art" aria-hidden="true"><span class="sheet"></span><span class="sheet front"><i></i><i></i><i></i><b>✓</b></span><span class="pencil"></span></div>
    </section>
    <div class="metrics">
      <div class="metric"><strong>${tasks.length}</strong>今日待做</div>
      <div class="metric"><strong>${completed}</strong>今日已提交</div>
      <div class="metric"><strong>${pending}</strong>待家长批改</div>
    </div>
    <section><div class="section-head"><div><h2>到期题目</h2><p class="muted">先做最早到期的题。</p></div></div>
      <div class="list">${tasks.length ? tasks.map(item => card(item, button("重做", "review", "outline", item.id))).join("")
        : empty(state.items.length ? "下一次到期后，题目会出现在这里。" : "还没有错题。请家长在错题本里录入第一道。")}</div></section>`;
}

function bookPage() {
  const items = state.items.filter(item => state.subject === "全部" || item.subject === state.subject)
    .sort((left, right) => left.due_on.localeCompare(right.due_on));
  return `<header class="section-head page-head"><div><h1>错题本</h1><p class="muted">查看、录入和修改语文与数学错题。</p></div>
    ${button("＋ 录入错题", "new")}</header>
    <div class="toolbar" aria-label="科目">${["全部", "语文", "数学"].map(subject =>
      `<button class="outline" data-action="filter" data-id="${subject}" aria-pressed="${state.subject === subject}">${subject}</button>`).join("")}</div>
    <div class="list">${items.length ? items.map(item => card(item,
      button("查看", "detail", "outline", item.id) + button("编辑", "edit", "soft", item.id), true)).join("")
      : empty("这个科目还没有错题。")}</div>`;
}

function parentPage() {
  const items = state.items.filter(item => item.result === "pending")
    .sort((left, right) => left.attempted_on.localeCompare(right.attempted_on));
  return `<header class="page-head"><h1>家长批改</h1><p class="muted">批改解答题后，系统会安排下次复习。</p></header>
    <div class="list">${items.length ? items.map(item => card(item, button("去批改", "mark", "outline", item.id))).join("")
      : empty("目前没有待批改的答题。")}</div>`;
}

function panel(title, body, back = "book") {
  const labels = { today: "今日复习", book: "错题本", parent: "家长批改", practice: "专项练习" };
  return `<section class="panel"><header class="panel-head"><h1>${title}</h1>
    <a class="button outline" href="#${back}">返回${labels[back]}</a></header>${body}</section>`;
}

function photo(item) {
  return item?.photo_path ? '<p id="photo-status" class="muted" role="status">正在加载题图…</p><img class="photo" id="photo" alt="错题原图" hidden>' : "";
}

function question(item) {
  return `<div>${tags(item)}</div>${item.prompt ? `<p class="question keep-lines">${safe(item.prompt)}</p>` : ""}${photo(item)}`;
}

function answerText(item) {
  if (item.kind !== "choice") return item.answer;
  const index = Number(item.answer) - 1;
  return letters[index] + "．" + item.choices[index];
}

function answerBox(item) {
  return `<div class="answer-box"><h3>参考答案</h3><p class="keep-lines">${safe(answerText(item))}</p>
    ${item.explanation ? `<h3>解析</h3><p class="keep-lines">${safe(item.explanation)}</p>` : ""}</div>`;
}

function detailPage(item) {
  const choices = item.kind === "choice" ? `<ol type="A">${item.choices.map(choice =>
    `<li class="keep-lines">${safe(choice)}</li>`).join("")}</ol>` : "";
  return panel("查看错题", `${question(item)}${choices}${answerBox(item)}
    ${item.mistake ? `<h3>错因</h3><p class="keep-lines">${safe(item.mistake)}</p>` : ""}
    <p class="muted">${results[item.result]}${item.result === "pending" ? "" : " · 下次复习 " + safe(item.due_on)}</p>
    ${item.feedback ? `<h3>家长评语</h3><p class="keep-lines">${safe(item.feedback)}</p>` : ""}
    <div class="row-actions">${button("编辑错题", "edit", "outline", item.id)}${button("删除", "delete", "danger", item.id)}</div>`);
}

function reviewPage(item) {
  if (state.outcome?.id === item.id) {
    const outcome = state.outcome;
    const label = { correct: "答对了", wrong: "这题明天再试", pending: "已交给家长批改" }[outcome.result];
    const next = due(state.items)[0];
    return panel(label, reviewResult(outcome) +
      (next ? button("下一题 →", "review", "primary", next.id) : '<a class="button primary" href="#today">完成本次复习</a>'), "today");
  }
  if (!due([item]).length) return panel("等待下次复习", empty("这道题目前没有到期。"), "today");
  return panel("重做错题", question(item) + reviewForm(item), "today");
}

function reviewResult(outcome) {
  return `<p class="keep-lines"><strong>你的答案</strong><br>${safe(outcome.kind === "choice"
    ? outcome.choices[Number(outcome.last_answer) - 1] : outcome.last_answer)}</p>
    ${outcome.result === "pending" ? '<p class="muted">家长批改后会安排下次复习。</p>'
      : answerBox(outcome) + `<p class="muted">下次复习 ${safe(outcome.due_on)}</p>`}`;
}

function reviewForm(item) {
  const input = item.kind === "choice"
    ? `<fieldset class="choose"><legend>选一个答案</legend>${item.choices.map((choice, index) =>
      `<label><input type="radio" name="response" value="${index + 1}" required><span>${letters[index]}．${safe(choice)}</span></label>`).join("")}</fieldset>`
    : `<label class="field">你的答案<textarea name="response" rows="${item.kind === "written" ? 5 : 2}" maxlength="4000" required></textarea></label>`;
  return `<form id="review-form" data-id="${safe(item.id)}">${input}
    <button class="primary" type="submit">提交答案</button><p class="error form-error" role="alert" hidden></p></form>`;
}

function markPage(item) {
  if (item.result !== "pending") return panel("家长批改", empty("这道题当前没有待批改的答题。"), "parent");
  return panel("批改答题", `${question(item)}<h3>多宝的答案</h3>
    <p class="keep-lines">${safe(item.last_answer)}</p>${answerBox(item)}
    <form id="mark-form" data-id="${safe(item.id)}">
      <label class="field">家长评语（可选）<textarea name="feedback" rows="2" maxlength="2000"></textarea></label>
      <div class="row-actions"><button type="submit" class="soft" value="wrong">判为答错</button>
      <button type="submit" class="primary" value="correct">判为答对</button></div>
      <p class="error form-error" role="alert" hidden></p>
    </form>`, "parent");
}

function options(values, chosen) {
  return values.map(([value, label]) => `<option value="${value}" ${value === chosen ? "selected" : ""}>${label}</option>`).join("");
}

function editPage(item) {
  return panel(item ? "编辑错题" : "录入错题", `<form id="edit-form" data-id="${safe(item?.id)}">
    <div class="columns">
      <label class="field">科目<select name="subject">${options([["语文", "语文"], ["数学", "数学"]], item?.subject)}</select></label>
      <label class="field">题型<select name="kind">${options(Object.entries(types), item?.kind || "fill")}</select></label>
    </div>
    <label class="field">章节或课外班（可选）<input name="topic" maxlength="80" value="${safe(item?.topic)}" placeholder="如 四则运算、课外班练习"></label>
    <div class="photo-box"><h3>题目照片（可选）</h3>
      <div class="toolbar"><label class="button outline">拍照<input id="camera" class="visually-hidden photo-input" type="file" accept="image/*" capture="environment"></label>
      <label class="button outline">选图片<input id="picker" class="visually-hidden photo-input" type="file" accept="image/*"></label>
      ${button("识别印刷文字", "ocr", "soft")}${button("移除照片", "clear-photo", "outline")}</div>
      <p id="photo-status" class="muted" role="status">${item?.photo_path ? "正在加载题图…" : "数学公式和手写内容请保留原图。"}</p>
      <img class="photo" id="photo" alt="错题照片预览" hidden></div>
    <label class="field">题干<textarea name="prompt" rows="3" maxlength="4000" placeholder="可以手输，也可以从照片识别">${safe(item?.prompt)}</textarea></label>
    <div id="choice-fields" ${item?.kind === "choice" ? "" : "hidden"}>
      <label class="field">选项<small>每行一个，至少 2 个，最多 6 个。按填写顺序对应 A 至 F。</small>
      <textarea name="choices" rows="4" maxlength="2000">${safe(item?.choices?.join("\n"))}</textarea></label>
      <label class="field">正确选项<select name="choice-answer">${options(letters.map((letter, index) => [String(index + 1), letter]), item?.answer)}</select></label>
    </div>
    <label class="field" id="answer-field" ${item?.kind === "choice" ? "hidden" : ""}>参考答案
      <small id="answer-hint">${item?.kind === "written" ? "供家长批改时查看。" : "有多种可接受的答案时，每行写一种。"}</small>
      <textarea name="answer" rows="3" maxlength="4000">${safe(item?.kind === "choice" ? "" : item?.answer)}</textarea></label>
    <label class="field">解析（可选）<textarea name="explanation" rows="3" maxlength="4000">${safe(item?.explanation)}</textarea></label>
    <label class="field">错因（可选）<input name="mistake" maxlength="300" value="${safe(item?.mistake)}"></label>
    <button type="submit" class="primary">保存错题</button><p class="error form-error" role="alert" hidden></p>
  </form>`);
}

function updatePhoto(blob) {
  const image = get("#photo");
  if (!image) return;
  if (routePhoto?.url) URL.revokeObjectURL(routePhoto.url);
  routePhoto.preview = blob;
  routePhoto.url = blob ? URL.createObjectURL(blob) : null;
  image.hidden = !blob;
  if (blob) image.src = routePhoto.url;
  else image.removeAttribute("src");
}

async function loadPhoto(item) {
  if (!item?.photo_path || !get("#photo")) return;
  const ticket = routePhoto;
  const selection = photoSelection;
  try {
    const blob = await state.store.photo(item.photo_path);
    if (routePhoto !== ticket || selection !== photoSelection) return;
    if (!blob) throw new Error("找不到照片");
    updatePhoto(blob);
    get("#photo-status").textContent = currentPage()[0] === "edit" ? "已保留原图。" : "";
  } catch {
    if (routePhoto === ticket && selection === photoSelection) get("#photo-status").textContent = "题图加载失败，请返回后重新打开。";
  }
}

function render() {
  if (routePhoto?.url) URL.revokeObjectURL(routePhoto.url);
  routePhoto = { url: null, preview: null, change: undefined };
  const [page, id] = currentPage();
  const nav = page.startsWith("practice") ? "practice" : ["book", "edit", "new", "detail"].includes(page)
    ? "book" : ["parent", "mark"].includes(page) ? "parent" : "today";
  for (const link of document.querySelectorAll("[data-page]")) {
    if (link.dataset.page === nav) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  const item = state.items.find(row => row.id === id);
  const pending = state.items.filter(row => row.result === "pending").length;
  get("#pending").hidden = !pending;
  get("#pending").textContent = pending;
  get("#account").textContent = state.user ? "家庭账号" : "家庭登录";
  get("#demo-status").hidden = Boolean(state.user) || !state.ready;
  get("#footer-status").textContent = state.user ? "家庭错题本 · 云端同步" : "示例体验 · 本次浏览有效";
  if (!state.ready) {
    content.innerHTML = empty("正在打开复习室…");
    return;
  }
  const singlePages = { detail: detailPage, review: reviewPage, mark: markPage, edit: editPage };
  if (Object.hasOwn(singlePages, page)) {
    content.innerHTML = item ? singlePages[page](item) : panel("找不到这道题", empty("请返回错题本。"));
    void loadPhoto(item);
  } else if (page === "new") content.innerHTML = editPage();
  else if (page === "book") content.innerHTML = bookPage();
  else if (page === "parent") content.innerHTML = parentPage();
  else if (page === "practice") content.innerHTML = practiceList();
  else if (page === "practice-new" || page === "practice-edit") {
    const practice = state.practices.find(row => row.id === id);
    content.innerHTML = page === "practice-edit" && !practice
      ? panel("找不到这份练习", empty("这份练习可能已被删除。"), "practice")
      : practiceEditor(practice);
    const form = get("#practice-form");
    if (form) practiceSelection(form);
  } else if (page === "practice-run") {
    const run = state.run?.id === id ? state.run : null;
    content.innerHTML = practiceRunPage(run);
    if (run && !run.outcome) void loadPhoto(currentPracticeCard(run));
  }
  else content.innerHTML = todayPage();
}

async function refresh() {
  const ticket = ++loadNumber;
  const store = state.store;
  const [items, practices] = await Promise.all([store.list(), store.listPractices()]);
  if (ticket !== loadNumber || store !== state.store) return;
  state.items = items;
  state.practices = practices;
}

function updateItem(saved) {
  loadNumber++;
  state.items = [...state.items.filter(item => item.id !== saved.id), saved];
}

function formError(form, text) {
  const error = form.querySelector(".form-error");
  error.textContent = text;
  error.hidden = !text;
}

async function withForm(form, action) {
  if (form.dataset.busy) return;
  form.dataset.busy = "true";
  const controls = [...form.querySelectorAll('button[type="submit"]')];
  controls.forEach(control => { control.disabled = true; });
  formError(form, "");
  try { await action(); }
  catch (error) {
    if (form.isConnected) formError(form, message(error));
    else notice(message(error), true);
  }
  finally {
    controls.forEach(control => { control.disabled = false; });
    delete form.dataset.busy;
  }
}

async function choosePhoto(file) {
  if (!file) return;
  const ticket = ++photoSelection;
  const view = routePhoto;
  view.processing = true;
  get("#photo-status").textContent = "正在准备图片…";
  try {
    if (file.size > 30 * 1024 * 1024) throw new Error("请选择小于 30 MB 的图片。");
    const image = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1800 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d", { alpha: false });
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.86));
    if (!blob) throw new Error("图片处理失败。");
    if (routePhoto !== view || ticket !== photoSelection) return;
    routePhoto.change = blob;
    updatePhoto(blob);
    get("#photo-status").textContent = "照片已就绪。可以识别题干或直接补填。";
  } catch {
    if (routePhoto === view && ticket === photoSelection) get("#photo-status").textContent = "图片无法读取。请换一张 JPG、PNG 或 WebP 照片。";
  } finally {
    if (ticket === photoSelection) view.processing = false;
  }
}

async function recognize(control) {
  const view = routePhoto;
  const image = view.preview;
  const status = get("#photo-status");
  const prompt = get("#edit-form")?.elements.prompt;
  if (!image || !prompt) { status.textContent = "请先选择一张照片。"; return; }
  control.disabled = true;
  const before = prompt.value;
  try {
    status.textContent = "正在加载识别组件，首次使用可能需要一点时间…";
    if (!ocrWorker) {
      ocrWorker = script("https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js", "Tesseract")
        .then(engine => engine.createWorker(["chi_sim", "eng"], 1, {
          workerPath: "https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/worker.min.js"
        })).catch(error => { ocrWorker = undefined; throw error; });
    }
    const worker = await ocrWorker;
    if (view !== routePhoto || view.preview !== image) return;
    status.textContent = "正在本机识别题图…";
    const { data } = await worker.recognize(image);
    if (view !== routePhoto || view.preview !== image) return;
    const text = data.text.trim();
    if (!text) { status.textContent = "没有识别到文字，请保留原图并手动输入。"; return; }
    if (!prompt.value.trim()) prompt.value = text.slice(0, 4000);
    else {
      status.replaceChildren("识别完成。", document.createTextNode(" "));
      const replace = document.createElement("button");
      replace.type = "button";
      replace.className = "outline";
      replace.textContent = "用识别结果替换题干";
      replace.onclick = () => {
        prompt.value = text.slice(0, 4000);
        status.textContent = "已填入题干，请核对错字和公式。";
      };
      if (prompt.value !== before) status.append("你已输入新内容。 ");
      status.append(replace);
      return;
    }
    status.textContent = "已填入题干，请核对错字和公式。";
  } catch {
    if (view === routePhoto) status.textContent = "识别失败。可以检查网络后重试，也可以直接使用原图。";
  } finally { control.disabled = false; }
}

async function dropPhoto(store, path) {
  if (path) await store.removePhoto(path).catch(() => {});
}

async function saveCard(form) {
  const data = new FormData(form);
  const value = name => String(data.get(name) ?? "").trim();
  const previous = state.items.find(item => item.id === form.dataset.id);
  const view = routePhoto;
  const store = state.store;
  if (view.processing) throw new Error("请等照片处理完再保存。");
  const id = previous?.id || crypto.randomUUID();
  const kind = value("kind");
  const choices = kind === "choice" ? value("choices").split("\n").map(line => line.trim()).filter(Boolean) : [];
  const answer = kind === "choice" ? value("choice-answer") : value("answer");
  if (kind === "choice" && (choices.length < 2 || choices.length > 6 || Number(answer) > choices.length)) {
    throw new Error("请填写 2 至 6 个选项，并选择一个已填写的正确选项。");
  }
  if (!answer) throw new Error("请填写参考答案。");
  if (!value("prompt") && !(view.change || (view.change === undefined && previous?.photo_path))) {
    throw new Error("请填写题干或添加题目照片。");
  }
  const initialPhoto = previous?.photo_path;
  const photoPath = view.change
    ? await store.upload(id, view.change)
    : view.change === null ? null : initialPhoto || null;
  const edits = {
    id, subject: value("subject"), kind, choices, answer, prompt: value("prompt"), topic: value("topic"),
    explanation: value("explanation"), mistake: value("mistake"), photo_path: photoPath
  };
  const changedQuestion = previous && (previous.kind !== kind || previous.answer !== answer ||
    previous.prompt !== edits.prompt || previous.photo_path !== photoPath ||
    JSON.stringify(previous.choices) !== JSON.stringify(choices));
  const reset = changedQuestion
    ? { result: "new", streak: 0, last_answer: "", feedback: "", attempted_on: null, due_on: day() }
    : {};
  const saved = await store.save(previous ? { ...previous, ...edits, ...reset } : { ...edits, due_on: day() }, previous);
  if (photoPath !== initialPhoto) void dropPhoto(store, initialPhoto);
  if (store !== state.store) return;
  updateItem(saved);
  go("book");
  notice("错题已保存。");
}

async function review(form) {
  const run = currentPage()[0] === "practice-run" ? state.run : null;
  const item = state.items.find(row => row.id === form.dataset.id);
  const response = String(new FormData(form).get("response") || "").trim();
  const eligible = run ? !run.outcome && currentPracticeCard(run) === item : item && due([item]).length;
  if (!item || !eligible) throw new Error("这道题暂时不需要复习。");
  if (!response) throw new Error("请先写下答案。");
  const store = state.store;
  const saved = await store.save({ ...item, ...submit(item, response) }, item);
  if (store !== state.store) return;
  updateItem(saved);
  if (!form.isConnected) return;
  if (run) {
    run.outcome = saved;
    run.results[saved.result]++;
  } else state.outcome = saved;
  render();
  if (run) window.scrollTo(0, 0);
}

async function savePractice(form) {
  const values = new FormData(form);
  const title = String(values.get("title") || "").trim();
  const cardIds = values.getAll("cards").map(String);
  if (!title) throw new Error("请填写练习名称。");
  if (!cardIds.length || cardIds.length > 100) throw new Error("请选择 1 至 100 道错题。");
  const previous = state.practices.find(practice => practice.id === form.dataset.id);
  const practice = { id: previous?.id || crypto.randomUUID(), title, card_ids: cardIds };
  const store = state.store;
  const saved = await store.savePractice(practice, previous);
  if (state.store !== store) return;
  loadNumber++;
  state.practices = [...state.practices.filter(row => row.id !== saved.id), saved];
  go("practice");
  notice("练习已保存。");
}

function startPractice(id) {
  const practice = state.practices.find(row => row.id === id);
  if (!practice) return;
  const ids = practiceCards(practice).filter(item => item.result !== "pending").map(item => item.id);
  if (!ids.length) {
    notice("这份练习目前没有可以作答的题。请先批改待批改题，或编辑练习补充题目。");
    return;
  }
  state.run = { id, title: practice.title, ids, index: 0, outcome: null, results: { correct: 0, wrong: 0, pending: 0 } };
  notice("");
  go("practice-run", id);
}

async function mark(form, judgment) {
  const item = state.items.find(row => row.id === form.dataset.id);
  if (item?.result !== "pending" || !["correct", "wrong"].includes(judgment)) throw new Error("请回到批改列表重试。");
  const feedback = String(new FormData(form).get("feedback") || "").trim();
  const store = state.store;
  const saved = await store.save({ ...item, ...schedule(item, judgment), feedback }, item);
  if (store !== state.store) return;
  updateItem(saved);
  go("parent");
  notice("批改已保存。下次复习 " + saved.due_on + "。");
}

function openDialog(title, body) {
  modal.innerHTML = `<header class="dialog-head"><h2 id="modal-title">${title}</h2>
    ${button("关闭", "close", "outline")}</header>${body}`;
  modal.showModal();
}

function account() {
  if (state.user) {
    openDialog("家庭账号", `<p class="keep-lines">${safe(state.user.email)}</p>
      <div class="toolbar">${button("修改密码", "password", "soft")}${button("退出登录", "signout", "outline")}</div>`);
  } else if (configured) {
    openDialog("家庭登录", `<p class="muted">使用家庭共用的邮箱和密码。</p>
      <form id="login-form"><label class="field">邮箱<input name="email" type="email" autocomplete="username" required></label>
        <label class="field">密码<input name="password" type="password" autocomplete="current-password" required></label>
        <button class="primary" type="submit">登录</button><p class="error form-error" role="alert" hidden></p></form>`);
  } else {
    openDialog("家庭登录", "<p>家庭同步尚未启用。现在可以用示例题体验，刷新页面会恢复初始示例。</p>");
  }
}

async function useSession(session) {
  const user = session?.user || null;
  if ((user?.id || null) === (state.user?.id || null) && state.ready) return;
  state.user = user;
  state.ready = false;
  state.outcome = null;
  state.run = null;
  state.items = [];
  state.practices = [];
  if (modal.open) modal.close();
  let store = demo;
  if (user) store = cloudStore(await client(), user.id);
  state.store = store;
  render();
  if (user) await store.initialize(samples());
  await refresh();
  state.ready = true;
  go("today");
  render();
}

async function signIn(form) {
  const formData = new FormData(form);
  const db = await client();
  const { data, error } = await db.auth.signInWithPassword({
    email: String(formData.get("email")).trim(),
    password: String(formData.get("password"))
  });
  if (error) throw new Error(error.code === "invalid_credentials" ? "邮箱或密码错误。" : message(error));
  await useSession(data.session);
}

function passwordForm() {
  modal.close();
  openDialog("修改家庭密码", `<p class="muted">改密码后，各设备需要重新登录。</p>
    <form id="password-form">
      <label class="field">当前密码<input name="current" type="password" autocomplete="current-password" required></label>
      <label class="field">新密码<input name="password" type="password" autocomplete="new-password" minlength="12" required></label>
      <label class="field">确认新密码<input name="confirm" type="password" autocomplete="new-password" minlength="12" required></label>
      <button class="primary" type="submit">保存新密码</button><p class="error form-error" role="alert" hidden></p>
    </form>`);
}

async function changePassword(form) {
  const data = new FormData(form);
  const current = String(data.get("current"));
  const password = String(data.get("password"));
  if (password !== data.get("confirm")) throw new Error("两次输入的新密码不一致。");
  if (password === current) throw new Error("请换一个新密码。");
  const email = state.user?.email;
  if (!email) throw new Error("请重新登录后再试。");
  const db = await client();
  const signIn = await db.auth.signInWithPassword({ email, password: current });
  if (signIn.error) throw new Error(signIn.error.code === "invalid_credentials" ? "当前密码不正确。" : message(signIn.error));
  const update = await db.auth.updateUser({ password });
  if (update.error) throw update.error;
  const signOut = await db.auth.signOut({ scope: "global" });
  if (!signOut.error) await useSession(null);
  if (modal.open) modal.close();
  notice(signOut.error ? "密码已更改。请退出后用新密码登录。" : "密码已更改。请用新密码登录。");
}

const quickPages = new Set(["review", "detail", "edit", "mark", "new"]);
document.addEventListener("click", async event => {
  const control = event.target.closest("[data-action]");
  if (!control) return;
  const { action, id } = control.dataset;
  if (quickPages.has(action)) { go(action, id); return; }
  if (action === "new-practice") { go("practice-new"); return; }
  if (action === "edit-practice") { go("practice-edit", id); return; }
  if (action === "start-practice") { startPractice(id); return; }
  if (action === "advance-practice" && state.run?.outcome) {
    state.run.outcome = null;
    state.run.index++;
    render();
    window.scrollTo(0, 0);
    return;
  }
  if (action === "filter") { state.subject = id; render(); return; }
  if (action === "close") { modal.close(); return; }
  if (action === "password") { passwordForm(); return; }
  if (action === "clear-photo") {
    photoSelection++;
    routePhoto.processing = false;
    routePhoto.change = null;
    updatePhoto(null);
    get("#photo-status").textContent = "照片已移除。";
    document.querySelectorAll(".photo-input").forEach(input => { input.value = ""; });
    return;
  }
  if (action === "ocr") { await recognize(control); return; }
  if (action === "delete") {
    openDialog("删除这道错题？", `<p>删除后会移除题目、照片和这道题的复习记录。</p>
      ${button("确认删除", "confirm-delete", "danger", id)}`);
    return;
  }
  if (action === "delete-practice") {
    openDialog("删除这份练习？", `<p>错题仍保存在错题本里。</p>
      ${button("确认删除", "confirm-delete-practice", "danger", id)}`);
    return;
  }
  control.disabled = true;
  try {
    if (action === "signout") {
      const db = await client();
      const { error } = await db.auth.signOut({ scope: "local" });
      if (error) throw error;
      await useSession(null);
    }
    if (action === "confirm-delete") {
      const item = state.items.find(row => row.id === id);
      if (!item) throw new Error("这道题已删除。");
      const store = state.store;
      await store.remove(item);
      void dropPhoto(store, item.photo_path);
      if (state.store !== store) return;
      loadNumber++;
      state.items = state.items.filter(row => row.id !== id);
      modal.close();
      go("book");
      notice("错题已删除。");
    }
    if (action === "confirm-delete-practice") {
      const practice = state.practices.find(row => row.id === id);
      if (!practice) throw new Error("这份练习已删除。");
      const store = state.store;
      await store.removePractice(practice);
      if (state.store !== store) return;
      loadNumber++;
      state.practices = state.practices.filter(row => row.id !== id);
      modal.close();
      go("practice");
      notice("练习已删除。");
    }
  } catch (error) {
    if (modal.open) modal.close();
    notice(message(error), true);
  } finally { control.disabled = false; }
});

document.addEventListener("submit", event => {
  const form = event.target;
  const actions = {
    "edit-form": () => saveCard(form), "review-form": () => review(form),
    "mark-form": () => mark(form, event.submitter?.value), "login-form": () => signIn(form),
    "password-form": () => changePassword(form), "practice-form": () => savePractice(form)
  };
  if (!Object.hasOwn(actions, form.id)) return;
  event.preventDefault();
  void withForm(form, actions[form.id]);
});

document.addEventListener("change", event => {
  const field = event.target;
  if (field.matches('#practice-form input[name="cards"]')) { practiceSelection(field.form); return; }
  if (field.matches(".photo-input")) { void choosePhoto(field.files[0]); return; }
  if (!field.matches('#edit-form select[name="kind"]')) return;
  get("#choice-fields").hidden = field.value !== "choice";
  get("#answer-field").hidden = field.value === "choice";
  get("#answer-hint").textContent = field.value === "written" ? "供家长批改时查看。" : "有多种可接受的答案时，每行写一种。";
});

get("#account").addEventListener("click", account);
window.addEventListener("hashchange", () => {
  if (currentPage()[0] !== "practice-run") state.run = null;
  if (currentPage()[0] !== "review" || currentPage()[1] !== state.outcome?.id) state.outcome = null;
  render();
  const title = content.querySelector("h1");
  if (title) {
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }
  window.scrollTo(0, 0);
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden || !state.ready || !["", "today", "book", "parent", "practice"].includes(currentPage()[0])) return;
  const route = location.hash;
  void refresh().then(() => { if (route === location.hash) render(); })
    .catch(error => notice("同步失败。 " + message(error), true));
});

try {
  let session;
  if (configured) {
    const db = await client();
    const response = await db.auth.getSession();
    if (response.error) throw response.error;
    session = response.data.session;
    db.auth.onAuthStateChange((event, updated) => {
      if (event === "SIGNED_OUT" && state.user) {
        setTimeout(() => { void useSession(updated).catch(error => notice(message(error), true)); }, 0);
      }
    });
  }
  await useSession(session);
} catch (error) {
  notice("复习室加载失败。请刷新页面重试。 " + message(error), true);
  if (!state.user) await useSession(null);
}
