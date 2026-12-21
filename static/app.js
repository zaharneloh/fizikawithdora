(() => {
  const MISTAKES_KEY = "physics_quiz_mistakes_v2";
  const THEME_KEY = "physics_quiz_theme_v1";

  const SECTION_LIST = [
    { key: "magnetism", title: "1. Магнитное поле в вакууме и веществе (1–11)" },
    { key: "em", title: "2. Индукция, колебания и уравнения Максвелла (12–22)" },
    { key: "optics", title: "3. Волновая оптика (23–35)" },
    { key: "quantum_opt", title: "4. Квантовая оптика и волны де Бройля (36–42)" },
    { key: "qm", title: "5. Квантовая механика и атом (43–61)" },
    { key: "solid_nuc", title: "6. Твёрдое тело и ядерная физика (62–68)" },
  ];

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

  const validQuestionIds = new Set(
    (Array.isArray(window.PHYSICS_QUESTIONS) ? window.PHYSICS_QUESTIONS : [])
      .map((q) => q && q.id)
      .filter((id) => Number.isInteger(id) && id > 0)
  );

  let useGoApi = false;
  let activeTab = "section";
  let selectedCount = 10;
  let lastQuery = { section: "all", ticket: 0, count: 10, ids: null };

  let deck = [];
  let currentIndex = 0;
  let score = 0;
  let streak = 0;
  let answered = false;
  let isChecking = false;
  let isLoadingQuiz = false;
  let sessionMistakes = [];

  function renderMath(el) {
    if (!el || typeof window.renderMathInElement !== "function") return;
    try {
      window.renderMathInElement(el, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "$", right: "$", display: false },
        ],
        throwOnError: false,
        strict: false,
        trust: false,
      });
    } catch {
      // В случае сбоя рендера остаётся читаемый текст
    }
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = 4000) {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      return await fetch(url, {
        ...options,
        signal: controller ? controller.signal : undefined,
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function initTheme() {
    let saved = "light";
    try {
      const raw = localStorage.getItem(THEME_KEY);
      if (raw === "dark" || raw === "light") saved = raw;
    } catch {
      // ignore
    }
    applyTheme(saved);
  }

  function applyTheme(theme) {
    const safeTheme = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", safeTheme);
    themeToggle.textContent = safeTheme === "dark" ? "☀️" : "🌙";
    try {
      localStorage.setItem(THEME_KEY, safeTheme);
    } catch {
      // ignore
    }
  }

  themeToggle.addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme");
    applyTheme(cur === "dark" ? "light" : "dark");
  });

  function loadStoredMistakes() {
    try {
      const raw = localStorage.getItem(MISTAKES_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      const cleaned = parsed.filter(
        (id) => Number.isInteger(id) && (validQuestionIds.size === 0 || validQuestionIds.has(id))
      );
      if (cleaned.length !== parsed.length) {
        saveStoredMistakes(cleaned);
      }
      return cleaned;
    } catch {
      return [];
    }
  }

  function saveStoredMistakes(ids) {
    try {
      const unique = Array.from(
        new Set(ids.filter((id) => Number.isInteger(id) && id > 0))
      );
      localStorage.setItem(MISTAKES_KEY, JSON.stringify(unique));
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

  function shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function buildLocalMeta() {
    const all = Array.isArray(window.PHYSICS_QUESTIONS) ? window.PHYSICS_QUESTIONS : [];
    const secCounts = {};
    const ticketMap = new Map();

    all.forEach((q) => {
      secCounts[q.section] = (secCounts[q.section] || 0) + 1;
      if (ticketMap.has(q.ticketNum)) {
        ticketMap.get(q.ticketNum).count++;
      } else {
        ticketMap.set(q.ticketNum, {
          num: q.ticketNum,
          title: q.ticket,
          section: q.section,
          count: 1,
        });
      }
    });

    const sections = [
      { key: "all", title: "Все разделы (билеты 1–68)", count: all.length },
      ...SECTION_LIST.map((s) => ({
        key: s.key,
        title: s.title,
        count: secCounts[s.key] || 0,
      })),
    ];

    const tickets = Array.from(ticketMap.values()).sort((a, b) => a.num - b.num);
    return { total: all.length, sections, tickets };
  }

  function renderMeta(data) {
    totalBadge.textContent = `В базе ${data.total} вопросов · ${data.tickets.length} билетов`;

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

  async function loadMeta() {
    const isStaticHost =
      location.protocol === "file:" || location.hostname.endsWith("github.io");
    if (!isStaticHost) {
      try {
        const res = await fetchWithTimeout("/api/meta");
        if (res.ok) {
          const data = await res.json();
          if (data && Array.isArray(data.sections) && Array.isArray(data.tickets)) {
            useGoApi = true;
            renderMeta(data);
            return;
          }
        }
      } catch {
        // Fallback на локальные данные ниже
      }
    }

    useGoApi = false;
    const localData = buildLocalMeta();
    if (!localData.total) {
      totalBadge.textContent = "Не удалось загрузить базу вопросов";
      return;
    }
    renderMeta(localData);
  }

  function getLocalQuiz(params) {
    const all = Array.isArray(window.PHYSICS_QUESTIONS) ? window.PHYSICS_QUESTIONS : [];
    let pool = [];
    if (params.ids && params.ids.length) {
      const set = new Set(params.ids);
      pool = all.filter((q) => set.has(q.id));
    } else if (params.ticket && params.ticket > 0) {
      pool = all.filter((q) => q.ticketNum === params.ticket);
    } else {
      pool = all.filter(
        (q) => !params.section || params.section === "all" || q.section === params.section
      );
    }

    let mixed = shuffle(pool);
    if (params.count > 0 && params.count < mixed.length) {
      mixed = mixed.slice(0, params.count);
    }

    return mixed.map((q) => ({
      id: q.id,
      section: q.section,
      ticketNum: q.ticketNum,
      ticket: q.ticket,
      question: q.question,
      options: shuffle(q.options),
    }));
  }

  async function fetchAndStart(params) {
    if (isLoadingQuiz) return;
    isLoadingQuiz = true;
    btnStart.disabled = true;

    try {
      let questions = [];
      if (useGoApi) {
        const qs = new URLSearchParams();
        if (params.ids && params.ids.length) {
          qs.set("ids", params.ids.join(","));
        } else if (params.ticket && params.ticket > 0) {
          qs.set("ticket", String(params.ticket));
        } else {
          qs.set("section", params.section || "all");
        }
        qs.set("count", String(params.count || 0));

        try {
          const res = await fetchWithTimeout(`/api/quiz?${qs.toString()}`);
          if (res.ok) {
            const data = await res.json();
            if (data && Array.isArray(data.questions)) {
              questions = data.questions;
            }
          }
        } catch {
          useGoApi = false;
        }
      }

      if (!questions.length) {
        questions = getLocalQuiz(params);
      }
      if (!questions.length) {
        return;
      }

      lastQuery = params;
      deck = questions;
      currentIndex = 0;
      score = 0;
      streak = 0;
      sessionMistakes = [];
      showScreen(screenQuiz);
      renderQuestion();
    } finally {
      isLoadingQuiz = false;
      btnStart.disabled = false;
    }
  }

  function renderQuestion() {
    answered = false;
    isChecking = false;
    const q = deck[currentIndex];
    const total = deck.length;

    quizTicket.textContent = `Билет ${q.ticket}`;
    quizProgress.textContent = `${currentIndex + 1} / ${total}`;
    scoreMini.textContent = `Верно: ${score}`;
    progressFill.style.width = `${((currentIndex + 1) / total) * 100}%`;

    streakPill.hidden = streak < 2;
    streakVal.textContent = String(streak);

    questionText.textContent = q.question;
    renderMath(questionText);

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
    renderMath(optionsList);
  }

  function checkLocalAnswer(id, chosenText) {
    const all = Array.isArray(window.PHYSICS_QUESTIONS) ? window.PHYSICS_QUESTIONS : [];
    const item = all.find((q) => q.id === id);
    if (!item) return null;
    const correctAnswer = item.options[item.correct];
    return {
      correct: chosenText === correctAnswer,
      correctAnswer,
      explanation: item.explanation,
    };
  }

  async function selectOption(chosenIdx, chosenText) {
    if (answered || isChecking) return;
    isChecking = true;

    const q = deck[currentIndex];
    const buttons = Array.from(optionsList.querySelectorAll(".option-btn"));
    buttons.forEach((b) => {
      b.disabled = true;
    });

    try {
      let result = null;
      if (useGoApi) {
        try {
          const res = await fetchWithTimeout("/api/check", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: q.id, answer: chosenText }),
          });
          if (res.ok) {
            result = await res.json();
          }
        } catch {
          useGoApi = false;
        }
      }

      if (!result) {
        result = checkLocalAnswer(q.id, chosenText);
      }
      if (!result) {
        buttons.forEach((b) => {
          b.disabled = false;
        });
        return;
      }

      answered = true;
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
      renderMath(feedbackBody);
      feedbackEl.hidden = false;
      btnNext.hidden = false;
      updateMistakesUI();
    } finally {
      isChecking = false;
    }
  }

  function goNext() {
    if (!answered) return;
    if (currentIndex + 1 < deck.length) {
      currentIndex++;
      renderQuestion();
    } else {
      showResults();
    }
  }

  function showResults() {
    showScreen(screenResult);
    const total = deck.length || 1;
    const pct = Math.round((score / total) * 100);
    resultScore.textContent = `${score} из ${deck.length}`;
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
      renderMath(resultMistakesList);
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
      fetchAndStart({ ticket: Number(ticketSelect.value), count: 0 });
    } else {
      fetchAndStart({ section: sectionSelect.value, count: selectedCount });
    }
  });

  btnMistakes.addEventListener("click", () => {
    const ids = loadStoredMistakes();
    if (!ids.length) return;
    fetchAndStart({ ids, count: 0 });
  });

  btnNext.addEventListener("click", goNext);
  btnQuit.addEventListener("click", goHome);
  btnBackHome.addEventListener("click", goHome);
  homeLink.addEventListener("click", goHome);

  btnRetry.addEventListener("click", () => {
    fetchAndStart(lastQuery);
  });

  btnRetryMistakes.addEventListener("click", () => {
    const ids = sessionMistakes.map((m) => m.id);
    if (!ids.length) return;
    fetchAndStart({ ids, count: 0 });
  });

  document.addEventListener("keydown", (e) => {
    if (screenQuiz.hidden) return;
    if (!answered && !isChecking && ["1", "2", "3", "4"].includes(e.key)) {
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
