(() => {
  const MISTAKES_KEY = "physics_quiz_mistakes_v2";
  const THEME_KEY = "physics_quiz_theme_v1";

  const screenStart = document.getElementById("screen-start");
  const screenQuiz = document.getElementById("screen-quiz");
  const screenResult = document.getElementById("screen-result");

  const homeLink = document.getElementById("home-link");
  const themeToggle = document.getElementById("theme-toggle");
  const totalBadge = document.getElementById("total-badge");
  const mistakesBadge = document.getElementById("mistakes-badge");
  const mistakesCountEl = document.getElementById("mistakes-count");

  const modeTabs = document.getElementById("mode-tabs");
  const panelSection = document.getElementById("panel-section");
  const panelTicket = document.getElementById("panel-ticket");
  const countGroup = document.getElementById("count-group");

  const sectionSelect = document.getElementById("section-select");
  const ticketSelect = document.getElementById("ticket-select");
  const countPills = document.getElementById("count-pills");
  const btnStart = document.getElementById("btn-start");
  const btnMistakes = document.getElementById("btn-mistakes");

  const quizTicket = document.getElementById("quiz-ticket");
  const streakPill = document.getElementById("streak-pill");
  const streakVal = document.getElementById("streak-val");
  const scoreMini = document.getElementById("score-mini");
  const quizProgress = document.getElementById("quiz-progress");
  const progressFill = document.getElementById("progress-fill");
  const questionText = document.getElementById("question-text");
  const optionsList = document.getElementById("options-list");
  const feedbackEl = document.getElementById("feedback");
  const feedbackTitle = document.getElementById("feedback-title");
  const feedbackBody = document.getElementById("feedback-body");
  const btnQuit = document.getElementById("btn-quit");
  const btnNext = document.getElementById("btn-next");

  const resultScore = document.getElementById("result-score");
  const resultPercent = document.getElementById("result-percent");
  const resultPerfect = document.getElementById("result-perfect");
  const resultMistakesWrap = document.getElementById("result-mistakes-wrap");
  const resultMistakesList = document.getElementById("result-mistakes-list");
  const btnRetry = document.getElementById("btn-retry");
  const btnRetryMistakes = document.getElementById("btn-retry-mistakes");
  const btnBackHome = document.getElementById("btn-back-home");

  let activeTab = "section";
  let selectedCount = 10;
  let lastQuery = "";

  let deck = [];
  let currentIndex = 0;
  let score = 0;
  let streak = 0;
  let answered = false;
  let sessionMistakes = [];

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY) || "light";
    applyTheme(saved);
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    themeToggle.textContent = theme === "dark" ? "☀️" : "🌙";
    localStorage.setItem(THEME_KEY, theme);
  }

  themeToggle.addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme");
    applyTheme(cur === "dark" ? "light" : "dark");
  });

  function loadStoredMistakes() {
    try {
      const raw = localStorage.getItem(MISTAKES_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveStoredMistakes(ids) {
    try {
      localStorage.setItem(MISTAKES_KEY, JSON.stringify(ids));
    } catch {
      // ignore
    }
  }

  function addMistakeId(id) {
    const ids = new Set(loadStoredMistakes());
    ids.add(id);
    saveStoredMistakes([...ids]);
  }

  function removeMistakeId(id) {
    saveStoredMistakes(loadStoredMistakes().filter((item) => item !== id));
  }

  function updateMistakesUI() {
    const count = loadStoredMistakes().length;
    mistakesCountEl.textContent = String(count);
    mistakesBadge.hidden = count === 0;
    btnMistakes.hidden = count === 0;
    if (count > 0) {
      btnMistakes.textContent = `Отработать ошибки (${count})`;
    }
  }

  function showScreen(screen) {
    screenStart.hidden = screen !== screenStart;
    screenQuiz.hidden = screen !== screenQuiz;
    screenResult.hidden = screen !== screenResult;
  }

  async function loadMeta() {
    const res = await fetch("/api/meta");
    const data = await res.json();
    totalBadge.textContent = `В базе ${data.total} вопросов · 68 билетов`;

    sectionSelect.innerHTML = "";
    data.sections.forEach((s) => {
      const opt = document.createElement("option");
      opt.value = s.key;
      opt.textContent = `${s.title} — ${s.count} вопр.`;
      sectionSelect.appendChild(opt);
    });

    ticketSelect.innerHTML = "";
    data.tickets.forEach((t) => {
      const opt = document.createElement("option");
      opt.value = String(t.num);
      opt.textContent = `${t.title} (${t.count} вопр.)`;
      ticketSelect.appendChild(opt);
    });
  }

  async function fetchAndStart(queryString) {
    const res = await fetch(`/api/quiz?${queryString}`);
    const data = await res.json();
    if (!data.questions || !data.questions.length) {
      return;
    }
    lastQuery = queryString;
    deck = data.questions;
    currentIndex = 0;
    score = 0;
    streak = 0;
    sessionMistakes = [];
    showScreen(screenQuiz);
    renderQuestion();
  }

  function renderQuestion() {
    answered = false;
    const q = deck[currentIndex];
    const total = deck.length;

    quizTicket.textContent = `Билет ${q.ticket}`;
    quizProgress.textContent = `${currentIndex + 1} / ${total}`;
    scoreMini.textContent = `Верно: ${score}`;
    progressFill.style.width = `${((currentIndex + 1) / total) * 100}%`;

    streakPill.hidden = streak < 2;
    streakVal.textContent = String(streak);

    questionText.textContent = q.question;
    optionsList.innerHTML = "";
    feedbackEl.hidden = true;
    feedbackEl.className = "feedback";
    btnNext.hidden = true;
    btnNext.textContent =
      currentIndex === total - 1 ? "Показать результат →" : "Дальше →";

    q.options.forEach((optText, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "option-btn";

      const keyBadge = document.createElement("span");
      keyBadge.className = "option-key";
      keyBadge.textContent = String(idx + 1);

      const label = document.createElement("span");
      label.textContent = optText;

      btn.append(keyBadge, label);
      btn.addEventListener("click", () => selectOption(idx, optText));
      optionsList.appendChild(btn);
    });
  }

  async function selectOption(chosenIdx, chosenText) {
    if (answered) return;
    answered = true;

    const q = deck[currentIndex];
    const buttons = Array.from(optionsList.querySelectorAll(".option-btn"));
    buttons.forEach((b) => {
      b.disabled = true;
    });

    const res = await fetch("/api/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: q.id, answer: chosenText }),
    });
    const result = await res.json();

    if (result.correct) {
      score++;
      streak++;
      removeMistakeId(q.id);
      buttons[chosenIdx].classList.add("correct");
      feedbackEl.className = "feedback ok";
      feedbackTitle.textContent = "Верно!";
    } else {
      streak = 0;
      addMistakeId(q.id);
      sessionMistakes.push({
        id: q.id,
        question: q.question,
        correctAnswer: result.correctAnswer,
        explanation: result.explanation,
      });
      buttons[chosenIdx].classList.add("wrong");
      const rightBtn = buttons.find(
        (b, i) => q.options[i] === result.correctAnswer
      );
      if (rightBtn) rightBtn.classList.add("correct");
      feedbackEl.className = "feedback bad";
      feedbackTitle.textContent = "Неверно";
    }

    scoreMini.textContent = `Верно: ${score}`;
    streakPill.hidden = streak < 2;
    streakVal.textContent = String(streak);
    feedbackBody.textContent = result.explanation;
    feedbackEl.hidden = false;
    btnNext.hidden = false;
    updateMistakesUI();
  }

  function goNext() {
    if (currentIndex + 1 < deck.length) {
      currentIndex++;
      renderQuestion();
    } else {
      showResults();
    }
  }

  function showResults() {
    showScreen(screenResult);
    const total = deck.length;
    const pct = Math.round((score / total) * 100);
    resultScore.textContent = `${score} из ${total}`;
    resultPercent.textContent = `${pct}%`;

    resultMistakesList.innerHTML = "";
    if (sessionMistakes.length > 0) {
      resultPerfect.hidden = true;
      resultMistakesWrap.hidden = false;
      btnRetryMistakes.hidden = false;
      sessionMistakes.forEach((m) => {
        const li = document.createElement("li");
        const qDiv = document.createElement("div");
        qDiv.className = "mistake-q";
        qDiv.textContent = m.question;

        const aDiv = document.createElement("div");
        aDiv.className = "mistake-a";
        aDiv.textContent = `Правильно: ${m.correctAnswer}`;

        const eDiv = document.createElement("div");
        eDiv.className = "mistake-exp";
        eDiv.textContent = m.explanation;

        li.append(qDiv, aDiv, eDiv);
        resultMistakesList.appendChild(li);
      });
    } else {
      resultPerfect.hidden = false;
      resultMistakesWrap.hidden = true;
      btnRetryMistakes.hidden = true;
    }
  }

  function goHome() {
    updateMistakesUI();
    showScreen(screenStart);
  }

  modeTabs.addEventListener("click", (e) => {
    const tab = e.target.closest(".tab");
    if (!tab) return;
    activeTab = tab.dataset.tab;
    modeTabs.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
    tab.classList.add("active");
    panelSection.hidden = activeTab !== "section";
    panelTicket.hidden = activeTab !== "ticket";
    countGroup.hidden = activeTab === "ticket";
  });

  countPills.addEventListener("click", (e) => {
    const btn = e.target.closest(".pill");
    if (!btn) return;
    countPills.querySelectorAll(".pill").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    selectedCount = Number(btn.dataset.count);
  });

  btnStart.addEventListener("click", () => {
    if (activeTab === "ticket") {
      const t = encodeURIComponent(ticketSelect.value);
      fetchAndStart(`ticket=${t}&count=0`);
    } else {
      const sec = encodeURIComponent(sectionSelect.value);
      fetchAndStart(`section=${sec}&count=${selectedCount}`);
    }
  });

  btnMistakes.addEventListener("click", () => {
    const ids = loadStoredMistakes();
    if (!ids.length) return;
    fetchAndStart(`ids=${encodeURIComponent(ids.join(","))}&count=0`);
  });

  btnNext.addEventListener("click", goNext);
  btnQuit.addEventListener("click", goHome);
  btnBackHome.addEventListener("click", goHome);
  homeLink.addEventListener("click", goHome);

  btnRetry.addEventListener("click", () => {
    if (lastQuery) fetchAndStart(lastQuery);
  });

  btnRetryMistakes.addEventListener("click", () => {
    const ids = sessionMistakes.map((m) => m.id);
    if (!ids.length) return;
    fetchAndStart(`ids=${encodeURIComponent(ids.join(","))}&count=0`);
  });

  document.addEventListener("keydown", (e) => {
    if (screenQuiz.hidden) return;
    if (!answered && ["1", "2", "3", "4"].includes(e.key)) {
      const idx = Number(e.key) - 1;
      const btns = optionsList.querySelectorAll(".option-btn");
      if (btns[idx]) btns[idx].click();
    } else if (answered && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      goNext();
    }
  });

  initTheme();
  updateMistakesUI();
  loadMeta();
})();
