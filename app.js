(function () {
  const DATA = window.KET_LISTENING_DATA;
  const STORAGE_KEY = "ket_listening_state_v2";
  const SESSION_KEY = "ket_listening_session_v1";
  const USER_PREFIX = "ket_listening_user_";
  const FIREBASE_DB_URL = "https://ketcup1-7-default-rtdb.asia-southeast1.firebasedatabase.app";
  const FIXED_USERS = ["pnl", "nthp", "dhn", "ntd", "phh", "vmp", "nbd", "btt", "vntd", "demo"];
  const ADMIN_USER = "admin";
  const ADMIN_PASS = "Admin@20267890";
  const ALL_VALID_USERS = [...FIXED_USERS, ADMIN_USER];
  const ADMIN_CONFIG_KEY = "ket_listening_admin_config_v1";
  const DEFAULT_TIMER_SEC = 1800; // 30 minutes
  const FIVE_MIN_SEC = 300;

  const PARTS_META = [
    { id: "part1", label: "Part 1", sub: "Questions 1–5 · Tranh", range: [1, 5] },
    { id: "part2", label: "Part 2", sub: "Questions 6–10 · Nối A–H", range: [6, 10] },
    { id: "part3", label: "Part 3", sub: "Questions 11–15 · Trắc nghiệm", range: [11, 15] },
    { id: "part4", label: "Part 4", sub: "Questions 16–20 · Điền từ", range: [16, 20] },
    { id: "part5", label: "Part 5", sub: "Questions 21–25 · Điền từ", range: [21, 25] }
  ];

  const FLAG_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 3v18h2v-7h10l-1.5-4L17 6H7V3H5z"/></svg>`;

  const state = {
    bookId: "ket1",
    testId: "t1",
    mode: "practice", // practice | answerkey | stats
    theme: "light",   // light | dark
    railCollapsed: false,
    partId: "part1",
    lastQuestion: null,
    inProgress: false,
    updatedAt: 0,
    timerSeconds: DEFAULT_TIMER_SEC,
    timerRunning: false,
    timerFinished: false,
    resultTableOpen: true,
    auth: {
      username: "",
      fullName: "",
      avatarDataUrl: "",
      passwordHash: ""
    },
    answers: {},      // { "ket1_t1": { "1": "B", ... } }
    answerHistory: {},// { "ket1_t1": { "1": [{ val: "A", ts: ... }, ...] } }
    flagged: {},      // { "ket1_t1": { "1": true, ... } }
    manualCorrect: {},// { "ket1_t1": { "16": true, ... } }
    submitted: {},    // { "ket1_t1": true }
    remainingTimes: {},// { "ket1_t1": 1120 }
    playedAudios: {}, // { "assets/audio/...": true }
    lockedTests: {},  // { "ket1_t1": true }
    testMeta: {},     // { "ket1_t1": { startedAt, submittedAt, device } }
    lastSeen: 0
  };

  const SEC_KEY = "ket_listening_sec_v1";
  const DEVTOOLS_PENALTIES = [5, 15, 30, 45, 60];
  let timerInterval = null;
  let currentAudioSrc = "";
  let lastValidAudioTime = 0;
  let adminSelectedUser = FIXED_USERS[0];
  let firebaseSyncTimer = null;
  let adminPollInterval = null;
  let configPollInterval = null;
  let presenceInterval = null;
  let chatPollInterval = null;
  let banCountdownInterval = null;
  let chatOpen = false;
  let chatPeer = null; // username or null (peer list)
  let lastRenderedThreadSig = "";
  let lastChatAlertSig = "";
  let adminConfig = { siteLocked: false, lockedUsers: {} };

  function testKey(bookId = state.bookId, testId = state.testId) {
    return `${bookId}_${testId}`;
  }

  function sanitizeUsername(raw) {
    return String(raw || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  }

  function buildPersistPayload() {
    return {
      bookId: state.bookId,
      testId: state.testId,
      partId: state.partId,
      lastQuestion: state.lastQuestion,
      inProgress: state.inProgress,
      timerSeconds: state.timerSeconds,
      theme: state.theme,
      railCollapsed: state.railCollapsed,
      updatedAt: state.updatedAt,
      auth: {
        username: state.auth.username,
        fullName: state.auth.fullName,
        avatarDataUrl: state.auth.avatarDataUrl,
        passwordHash: state.auth.passwordHash
      },
      answers: state.answers,
      answerHistory: state.answerHistory,
      flagged: state.flagged,
      manualCorrect: state.manualCorrect,
      submitted: state.submitted,
      remainingTimes: state.remainingTimes,
      playedAudios: state.playedAudios,
      lockedTests: state.lockedTests,
      testMeta: state.testMeta,
      lastSeen: state.lastSeen || Date.now()
    };
  }

  function applyLoadedPayload(saved) {
    if (!saved || typeof saved !== "object") return;
    if (saved.bookId && DATA.books.some(b => b.id === saved.bookId)) state.bookId = saved.bookId;
    if (saved.testId) state.testId = saved.testId;
    if (saved.partId) state.partId = saved.partId;
    if (saved.lastQuestion) state.lastQuestion = saved.lastQuestion;
    if (typeof saved.inProgress === "boolean") state.inProgress = saved.inProgress;
    if (typeof saved.timerSeconds === "number" && saved.timerSeconds >= 0 && saved.timerSeconds <= DEFAULT_TIMER_SEC) {
      state.timerSeconds = saved.timerSeconds;
    }
    if (saved.theme === "dark" || saved.theme === "light") state.theme = saved.theme;
    if (typeof saved.railCollapsed === "boolean") state.railCollapsed = saved.railCollapsed;
    if (typeof saved.updatedAt === "number") state.updatedAt = saved.updatedAt;
    if (saved.auth && saved.auth.username) {
      state.auth = {
        username: saved.auth.username,
        fullName: saved.auth.fullName || saved.auth.username,
        avatarDataUrl: saved.auth.avatarDataUrl || "",
        passwordHash: saved.auth.passwordHash || ""
      };
    }
    state.answers = saved.answers || {};
    state.answerHistory = saved.answerHistory || {};
    state.flagged = saved.flagged || {};
    state.manualCorrect = saved.manualCorrect || {};
    state.submitted = saved.submitted || {};
    state.remainingTimes = saved.remainingTimes || {};
    state.playedAudios = saved.playedAudios || {};
    state.lockedTests = saved.lockedTests || {};
    state.testMeta = saved.testMeta || {};
    state.lastSeen = saved.lastSeen || 0;
  }

  function isTestLocked(bookId = state.bookId, testId = state.testId) {
    return Boolean(state.lockedTests && state.lockedTests[testKey(bookId, testId)]);
  }

  function detectDeviceInfo() {
    const ua = navigator.userAgent || "";
    let os = "Thiết bị khác";
    if (/Android/i.test(ua)) os = "Điện thoại Android";
    else if (/iPhone/i.test(ua)) os = "iPhone (iOS)";
    else if (/iPad/i.test(ua)) os = "iPad (iOS)";
    else if (/Windows/i.test(ua)) os = "Máy tính Windows";
    else if (/Macintosh|Mac OS/i.test(ua)) os = "Máy tính Mac";
    else if (/Linux/i.test(ua)) os = "Máy tính Linux";

    let browser = "Trình duyệt";
    if (/Edg\//i.test(ua)) browser = "Edge";
    else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = "Chrome";
    else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = "Safari";
    else if (/Firefox\//i.test(ua)) browser = "Firefox";
    return `${os} · ${browser}`;
  }

  function touchTestMeta(k, isSubmit = false) {
    if (!state.testMeta) state.testMeta = {};
    const existing = state.testMeta[k] || {};
    const now = Date.now();
    state.testMeta[k] = {
      startedAt: existing.startedAt || now,
      submittedAt: isSubmit ? now : (existing.submittedAt || 0),
      device: detectDeviceInfo()
    };
  }

  function getActiveStorageKey() {
    return state.auth.username ? `${USER_PREFIX}${sanitizeUsername(state.auth.username)}` : STORAGE_KEY;
  }

  function loadPersisted() {
    try {
      const sessionUser = sanitizeUsername(localStorage.getItem(SESSION_KEY) || "");
      if (!sessionUser || !ALL_VALID_USERS.includes(sessionUser)) return;
      const raw = localStorage.getItem(`${USER_PREFIX}${sessionUser}`);
      if (raw) {
        applyLoadedPayload(JSON.parse(raw));
      } else {
        state.auth = { username: sessionUser, fullName: sessionUser.toUpperCase(), avatarDataUrl: "", passwordHash: "" };
      }
    } catch (e) {
      // ignore storage errors
    }
  }

  function getFirebaseBaseUrl() {
    return String(FIREBASE_DB_URL || "").trim().replace(/\/+$/, "");
  }

  async function pullUserFromFirebase(username) {
    const base = getFirebaseBaseUrl();
    if (!base || !username || username === ADMIN_USER) return null;
    try {
      const res = await fetch(`${base}/ket_users/${encodeURIComponent(sanitizeUsername(username))}.json`, {
        cache: "no-store"
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data && typeof data === "object" ? data : null;
    } catch (e) {
      return null;
    }
  }

  async function pullAllUsersFromFirebase() {
    const base = getFirebaseBaseUrl();
    if (!base) return null;
    try {
      const res = await fetch(`${base}/ket_users.json`, { cache: "no-store" });
      if (!res.ok) return null;
      const data = await res.json();
      return data && typeof data === "object" ? data : {};
    } catch (e) {
      return null;
    }
  }

  async function deleteUserFromFirebase(username) {
    const base = getFirebaseBaseUrl();
    if (!base || !username) return;
    try {
      await fetch(`${base}/ket_users/${encodeURIComponent(sanitizeUsername(username))}.json`, {
        method: "DELETE"
      });
    } catch (e) { /* ignore */ }
  }

  function loadLocalAdminConfig() {
    try {
      const raw = localStorage.getItem(ADMIN_CONFIG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          adminConfig = {
            siteLocked: Boolean(parsed.siteLocked),
            lockedUsers: parsed.lockedUsers && typeof parsed.lockedUsers === "object" ? parsed.lockedUsers : {}
          };
        }
      }
    } catch (e) { /* ignore */ }
    return adminConfig;
  }

  async function pullAdminConfigFromFirebase() {
    loadLocalAdminConfig();
    const base = getFirebaseBaseUrl();
    if (!base) return adminConfig;
    try {
      const res = await fetch(`${base}/ket_users/_admin_config.json`, { cache: "no-store" });
      if (!res.ok) return adminConfig;
      const data = await res.json();
      if (data && typeof data === "object") {
        adminConfig = {
          siteLocked: Boolean(data.siteLocked),
          lockedUsers: data.lockedUsers && typeof data.lockedUsers === "object" ? data.lockedUsers : {}
        };
        localStorage.setItem(ADMIN_CONFIG_KEY, JSON.stringify(adminConfig));
      }
    } catch (e) { /* ignore */ }
    return adminConfig;
  }

  async function saveAdminConfig(nextCfg) {
    adminConfig = {
      siteLocked: Boolean(nextCfg.siteLocked),
      lockedUsers: nextCfg.lockedUsers && typeof nextCfg.lockedUsers === "object" ? nextCfg.lockedUsers : {}
    };
    try {
      localStorage.setItem(ADMIN_CONFIG_KEY, JSON.stringify(adminConfig));
    } catch (e) { /* ignore */ }
    const base = getFirebaseBaseUrl();
    if (!base) return;
    try {
      await fetch(`${base}/ket_users/_admin_config.json`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(adminConfig)
      });
    } catch (e) { /* ignore */ }
  }

  function syncToFirebase(immediate = false) {
    const base = getFirebaseBaseUrl();
    const uname = sanitizeUsername(state.auth.username);
    if (!base || !uname || uname === ADMIN_USER) return;

    const pushNow = async () => {
      try {
        const el = document.getElementById("saveStatusText");
        if (el) el.textContent = "Đang đồng bộ...";
        const payload = buildPersistPayload();
        const res = await fetch(`${base}/ket_users/${encodeURIComponent(uname)}.json`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          keepalive: true
        });
        if (res.ok && el) {
          el.textContent = "Đã đồng bộ mọi thiết bị";
          setTimeout(() => { el.textContent = "Tự lưu & đồng bộ"; }, 1400);
        }
      } catch (e) {
        const el = document.getElementById("saveStatusText");
        if (el) el.textContent = "Đã lưu trên thiết bị";
      }
    };

    if (immediate) {
      clearTimeout(firebaseSyncTimer);
      pushNow();
    } else {
      clearTimeout(firebaseSyncTimer);
      firebaseSyncTimer = setTimeout(pushNow, 500);
    }
  }

  function savePersisted(immediateSync = false) {
    try {
      state.updatedAt = Date.now();
      const payload = buildPersistPayload();
      localStorage.setItem(getActiveStorageKey(), JSON.stringify(payload));
      if (state.auth.username) {
        localStorage.setItem(SESSION_KEY, sanitizeUsername(state.auth.username));
      }
      const el = document.getElementById("saveStatusText");
      if (el) {
        el.textContent = "Đã lưu trên thiết bị";
        setTimeout(() => {
          el.textContent = getFirebaseBaseUrl() ? "Tự lưu & đồng bộ" : "Tự lưu trên thiết bị";
        }, 1200);
      }
      syncToFirebase(immediateSync);
    } catch (e) {
      // ignore quota errors
    }
  }

  function getCurrentBook() {
    return DATA.books.find(b => b.id === state.bookId) || DATA.books[0];
  }

  function getCurrentTest() {
    const book = getCurrentBook();
    return book.tests.find(t => t.id === state.testId) || book.tests[0];
  }

  function getTestAnswers(bookId = state.bookId, testId = state.testId) {
    const k = testKey(bookId, testId);
    if (!state.answers[k]) state.answers[k] = {};
    return state.answers[k];
  }

  function getTestFlags(bookId = state.bookId, testId = state.testId) {
    const k = testKey(bookId, testId);
    if (!state.flagged[k]) state.flagged[k] = {};
    return state.flagged[k];
  }

  function getTestManualCorrect(bookId = state.bookId, testId = state.testId) {
    const k = testKey(bookId, testId);
    if (!state.manualCorrect[k]) state.manualCorrect[k] = {};
    return state.manualCorrect[k];
  }

  function isTestSubmitted(bookId = state.bookId, testId = state.testId) {
    return Boolean(state.submitted[testKey(bookId, testId)]);
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // Answer normalization & grading
  function normalizeText(s) {
    return String(s ?? "")
      .trim()
      .toLowerCase()
      .replace(/[’‘]/g, "'")
      .replace(/\s+/g, " ")
      .replace(/^[.,;:!?]+|[.,;:!?]+$/g, "");
  }

  function normalizeNoSpace(s) {
    return normalizeText(s).replace(/\s+/g, "");
  }

  function expandKeyVariants(keyStr) {
    const parts = String(keyStr ?? "").split("/");
    const variants = new Set();
    for (const raw of parts) {
      const p = raw.trim();
      if (!p) continue;
      // Variant 1: strip parentheses markers, keep inner text
      const withInner = p.replace(/\(([^)]+)\)/g, "$1");
      variants.add(normalizeText(withInner));
      // Variant 2: remove parenthesized optional text completely
      const withoutInner = p.replace(/\([^)]+\)/g, "");
      variants.add(normalizeText(withoutInner));
    }
    return Array.from(variants).filter(Boolean);
  }

  function isAnswerCorrect(qNum, userVal, keyVal) {
    const u = normalizeText(userVal);
    if (!u) return false;
    if (Number(qNum) <= 15) {
      return u === normalizeText(keyVal);
    }
    const uNoSpace = normalizeNoSpace(userVal);
    const accepted = expandKeyVariants(keyVal);
    return accepted.some(v => v === u || v.replace(/\s+/g, "") === uNoSpace);
  }

  function isQuestionCorrect(qNum, userVal, keyVal, bookId = state.bookId, testId = state.testId) {
    const manual = getTestManualCorrect(bookId, testId);
    if (manual[String(qNum)]) return true;
    return isAnswerCorrect(qNum, userVal, keyVal);
  }

  function formatScore5(correct, total = 25) {
    const val = (correct / total) * 5;
    return val.toFixed(2).replace(/\.?0+$/, "");
  }

  function computeTestScore(book, test) {
    const ans = getTestAnswers(book.id, test.id);
    let answered = 0;
    let correct = 0;
    for (let q = 1; q <= 25; q++) {
      const u = ans[String(q)];
      if (u && String(u).trim() !== "") {
        answered++;
      }
      if (isQuestionCorrect(q, u, test.keys[String(q)], book.id, test.id)) {
        correct++;
      }
    }
    return { answered, correct, total: 25, score5: formatScore5(correct, 25) };
  }

  function renderPieChartHtml(answered, correct, total = 25) {
    const wrong = Math.max(0, answered - correct);
    const unanswered = Math.max(0, total - answered);
    const pct = Math.round((correct / total) * 100);
    const score5 = formatScore5(correct, total);

    const r = 52;
    const c = 2 * Math.PI * r;
    const lenCorrect = (correct / total) * c;
    const lenWrong = (wrong / total) * c;
    const lenUnanswered = Math.max(0, c - lenCorrect - lenWrong);

    return `
      <div class="result-chart-row">
        <div class="pie-chart-box" aria-label="Biểu đồ tròn kết quả">
          <svg class="pie-svg" viewBox="0 0 132 132">
            <circle cx="66" cy="66" r="${r}" fill="none" stroke="#e5e3dc" stroke-width="18"></circle>
            ${lenWrong > 0 ? `<circle cx="66" cy="66" r="${r}" fill="none" stroke="#b43c3c" stroke-width="18" stroke-dasharray="${lenWrong} ${c}" stroke-dashoffset="${-lenCorrect}"></circle>` : ""}
            ${lenCorrect > 0 ? `<circle cx="66" cy="66" r="${r}" fill="none" stroke="#2f855a" stroke-width="18" stroke-dasharray="${lenCorrect} ${c}" stroke-dashoffset="0"></circle>` : ""}
          </svg>
          <div class="pie-center">
            <span class="pie-center-score">${score5}/5</span>
            <span class="pie-center-sub">${pct}%</span>
          </div>
        </div>
        <div class="result-stats-col">
          <div class="result-stats-grid">
            <div class="stat-chip">
              <div class="stat-chip-label">Đã trả lời</div>
              <div class="stat-chip-val">${answered}/${total}</div>
            </div>
            <div class="stat-chip">
              <div class="stat-chip-label">Số câu đúng</div>
              <div class="stat-chip-val">${correct}/${total} (${pct}%)</div>
            </div>
            <div class="stat-chip is-primary">
              <div class="stat-chip-label">Số điểm (thang 5)</div>
              <div class="stat-chip-val">${score5} / 5</div>
            </div>
          </div>
          <div class="pie-legend">
            <span class="legend-item"><span class="legend-dot" style="background:#2f855a;"></span>Đúng: <strong>${correct}</strong></span>
            <span class="legend-item"><span class="legend-dot" style="background:#b43c3c;"></span>Sai: <strong>${wrong}</strong></span>
            <span class="legend-item"><span class="legend-dot" style="background:#e5e3dc;"></span>Chưa làm: <strong>${unanswered}</strong></span>
          </div>
        </div>
      </div>
    `;
  }

  // Timer
  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `00:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function formatAudioTime(sec) {
    if (!isFinite(sec) || sec < 0) return "00:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function updateTimerUI() {
    const clock = document.getElementById("timerClock");
    const elapsedClock = document.getElementById("timerElapsedClock");
    const floatingBox = document.getElementById("floatingTimer");
    const floatingWrap = floatingBox ? floatingBox.closest(".sticky-timer-wrap") : null;
    const floatingClock = document.getElementById("floatingTimerClock");
    const meta = document.getElementById("timerMeta");
    const btnToggle = document.getElementById("btnTimerToggle");
    const btnFinish = document.getElementById("btnFinishTest");
    const submitted = isTestSubmitted();
    const k = testKey();
    const displaySeconds = submitted && typeof state.remainingTimes[k] === "number"
      ? state.remainingTimes[k]
      : state.timerSeconds;
    const elapsedSeconds = Math.max(0, DEFAULT_TIMER_SEC - displaySeconds);

    const formatted = formatTime(displaySeconds);
    clock.textContent = formatted;
    if (elapsedClock) elapsedClock.textContent = formatTime(elapsedSeconds);
    floatingClock.textContent = formatted;

    const isRed = displaySeconds <= FIVE_MIN_SEC;
    clock.classList.toggle("is-red", isRed);
    clock.classList.toggle("is-green", !isRed);
    floatingBox.classList.toggle("is-red", isRed);
    floatingBox.classList.toggle("is-green", !isRed);

    if (floatingWrap) {
      const showSticky = state.timerRunning || (state.timerSeconds < DEFAULT_TIMER_SEC && !submitted);
      floatingWrap.classList.toggle("visible", showSticky);
    }

    if (state.timerFinished || submitted) {
      const locked = isTestLocked();
      meta.textContent = submitted
        ? (locked ? "Đã nộp bài & khóa làm lại (chỉ Admin mở khóa)" : "Đã nộp bài & chấm điểm")
        : "Hết thời gian làm bài";
      btnToggle.disabled = submitted && locked;
      btnToggle.textContent = submitted ? (locked ? "🔒 Đã khóa làm lại" : "Làm lại đề này") : "Đặt lại đồng hồ";
      btnFinish.disabled = submitted;
      btnFinish.textContent = submitted ? "Đã gửi bài" : "Gửi toàn bộ bài";
      const btnLock = document.getElementById("btnLockTest");
      if (btnLock) {
        if (submitted) {
          btnLock.style.display = "inline-flex";
          btnLock.disabled = locked;
          btnLock.textContent = locked ? "🔒 Đã khóa bài" : "🔒 Khóa bài";
          btnLock.classList.add("btn-lock-test");
          btnLock.classList.toggle("is-locked", locked);
        } else {
          btnLock.style.display = "none";
        }
      }
    } else if (state.timerRunning) {
      meta.textContent = isRed ? "5 phút cuối! Hãy kiểm tra lại đáp án" : "Đang làm bài · Audio tự động phát (không thể tạm dừng)";
      btnToggle.disabled = true;
      btnToggle.textContent = "Đang làm bài";
      btnFinish.disabled = false;
      btnFinish.textContent = "Gửi toàn bộ bài";
      const btnLock = document.getElementById("btnLockTest");
      if (btnLock) btnLock.style.display = "none";
    } else {
      meta.textContent = "Chưa bắt đầu · 30 phút (bao gồm 8 phút chuyển đáp án)";
      btnToggle.disabled = false;
      const btnLock = document.getElementById("btnLockTest");
      if (btnLock) btnLock.style.display = "none";
      btnToggle.textContent = "Bắt đầu làm bài";
      btnFinish.disabled = true;
      btnFinish.textContent = "Gửi toàn bộ bài";
    }
  }

  function isExamStarted() {
    const hasAnswers = Object.keys(getTestAnswers()).length > 0;
    return state.timerRunning || state.timerFinished || isTestSubmitted() || state.timerSeconds < DEFAULT_TIMER_SEC || state.inProgress || hasAnswers;
  }

  function enterFullscreen() {
    const el = document.documentElement;
    const req = el.requestFullscreen || el.webkitRequestFullscreen || el.mozRequestFullScreen || el.msRequestFullscreen;
    if (req && !document.fullscreenElement) {
      Promise.resolve(req.call(el)).catch(() => {});
    }
  }

  function startAudioFromStartButton() {
    const audioEl = document.getElementById("audioPlayer");
    const submitted = isTestSubmitted();
    if (!submitted && state.playedAudios[currentAudioSrc]) return;
    audioEl.play().catch(() => {
      // ignore autoplay block if any
    });
  }

  function beginExam() {
    if (state.timerRunning || isTestSubmitted()) return;
    enterFullscreen();
    state.railCollapsed = true;
    state.timerRunning = true;
    state.inProgress = true;
    state.mode = "practice";
    touchTestMeta(testKey(), false);
    savePersisted(true);
    renderAll();
    startAudioFromStartButton();
    timerInterval = setInterval(() => {
      if (state.timerSeconds > 0) {
        state.timerSeconds--;
        updateTimerUI();
        if (state.timerSeconds % 10 === 0) {
          savePersisted(false);
        }
      } else {
        clearInterval(timerInterval);
        state.timerRunning = false;
        state.timerFinished = true;
        savePersisted(true);
        updateTimerUI();
        updateAudioControlsUI();
      }
    }, 1000);
  }

  function toggleTimer() {
    if (isTestSubmitted()) {
      resetCurrentTest();
      return;
    }
    if (state.timerFinished) {
      resetTimer();
      return;
    }
    if (!state.timerRunning) {
      document.getElementById("rulesModal").classList.add("open");
    }
  }

  function resetTimer() {
    clearInterval(timerInterval);
    state.timerSeconds = DEFAULT_TIMER_SEC;
    state.timerRunning = false;
    state.timerFinished = false;
    updateTimerUI();
  }

  // Custom Audio Player
  function updateAudioControlsUI() {
    const audioEl = document.getElementById("audioPlayer");
    const btnPlay = document.getElementById("btnAudioPlay");
    const btnBack = document.getElementById("btnSeekBack");
    const btnFwd = document.getElementById("btnSeekFwd");
    const progressWrap = document.getElementById("audioProgressWrap");
    const progressFill = document.getElementById("audioProgressFill");
    const timeText = document.getElementById("audioTimeText");
    const lockTag = document.getElementById("audioLockTag");

    const submitted = isTestSubmitted();
    const alreadyPlayedOnce = Boolean(state.playedAudios[currentAudioSrc]);

    // Seek controls only visible/enabled AFTER submission
    btnBack.style.display = submitted ? "inline-flex" : "none";
    btnFwd.style.display = submitted ? "inline-flex" : "none";
    progressWrap.classList.toggle("seekable", submitted);

    if (submitted) {
      lockTag.textContent = "🔓 Đã nộp bài · Bật/tạm dừng tự do";
      lockTag.classList.add("unlocked");
      btnPlay.disabled = false;
      btnPlay.textContent = audioEl.paused ? "▶ Phát Audio" : "⏸ Tạm dừng";
    } else if (alreadyPlayedOnce) {
      lockTag.textContent = "🔒 Đã nghe 1/1 lần";
      lockTag.classList.remove("unlocked");
      btnPlay.disabled = true;
      btnPlay.textContent = "✓ Đã nghe xong (1/1)";
    } else if (state.timerRunning) {
      lockTag.textContent = "🔒 Đang làm bài · Không tạm dừng / tua";
      lockTag.classList.remove("unlocked");
      btnPlay.disabled = !audioEl.paused;
      btnPlay.textContent = audioEl.paused ? "▶ Phát Audio (1 lần)" : "🔊 Đang phát (không thể dừng)";
    } else {
      lockTag.textContent = "🔒 Nghe 1 lần · Không tua";
      lockTag.classList.remove("unlocked");
      btnPlay.disabled = true;
      btnPlay.textContent = "Ấn 'Bắt đầu làm bài' để phát";
    }

    const dur = audioEl.duration || 0;
    const cur = audioEl.currentTime || 0;
    const pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;
    progressFill.style.width = `${pct}%`;
    timeText.textContent = `${formatAudioTime(cur)} / ${formatAudioTime(dur)}`;
  }

  function updateAudioBar() {
    const audioBar = document.getElementById("audioBar");
    if (audioBar) {
      audioBar.style.display = isExamStarted() ? "" : "none";
    }
    const book = getCurrentBook();
    const test = getCurrentTest();
    const audioEl = document.getElementById("audioPlayer");
    const badge = document.getElementById("audioBadge");
    const title = document.getElementById("audioTitle");
    const sub = document.getElementById("audioSub");
    const submitted = isTestSubmitted();

    let targetSrc = "";
    if (test.audio.mode === "single") {
      targetSrc = test.audio.src;
      badge.textContent = "FULL TEST AUDIO";
      title.textContent = `${book.title} · ${test.title}`;
      sub.textContent = submitted ? "Đã nộp bài · Bật/tạm dừng hoặc tua lại audio tùy ý" : "1 file audio · Chỉ nghe 1 lần, không tua khi đang làm bài";
    } else {
      targetSrc = test.audio.tracks[state.partId] || test.audio.tracks.part1;
      const partIdx = PARTS_META.findIndex(p => p.id === state.partId) + 1;
      const trackMatch = targetSrc.match(/track(\d+)\.mp3/);
      const trackNum = trackMatch ? trackMatch[1] : String(partIdx).padStart(2, "0");
      badge.textContent = `PART ${partIdx} · TRACK ${trackNum}`;
      title.textContent = `${book.title} · ${test.title} · Part ${partIdx}`;
      sub.textContent = submitted ? "Đã nộp bài · Bật/tạm dừng hoặc tua lại audio tùy ý" : "Mỗi Part nghe 1 lần · Không tua khi đang làm bài";
    }

    if (currentAudioSrc !== targetSrc) {
      currentAudioSrc = targetSrc;
      lastValidAudioTime = 0;
      audioEl.src = targetSrc;
      if (state.timerRunning && !submitted && !state.playedAudios[currentAudioSrc]) {
        audioEl.play().catch(() => {});
      }
    }
    audioEl.defaultPlaybackRate = 1;
    audioEl.playbackRate = 1;
    updateAudioControlsUI();
  }

  // Render Books & Tests
  function renderBooks() {
    const grid = document.getElementById("bookGrid");
    grid.innerHTML = DATA.books.map(b => {
      const doneTests = b.tests.filter(t => isTestSubmitted(b.id, t.id)).length;
      const subText = doneTests > 0 ? `${doneTests}/4 đề đã chấm · 25 câu/đề` : b.subtitle;
      return `
        <button class="book-card ${b.id === state.bookId ? "active" : ""}" data-book="${b.id}">
          <div class="book-card-title">${escapeHtml(b.title)}</div>
          <div class="book-card-sub">${escapeHtml(subText)}</div>
        </button>
      `;
    }).join("");

    grid.querySelectorAll(".book-card").forEach(btn => {
      btn.addEventListener("click", () => {
        state.bookId = btn.dataset.book;
        state.testId = "t1";
        state.partId = "part1";
        resetTimer();
        savePersisted();
        renderAll();
      });
    });
  }

  function renderTests() {
    const book = getCurrentBook();
    document.getElementById("currentBookHeading").textContent = book.title;
    document.getElementById("footerBook").textContent = book.title;

    const grid = document.getElementById("testGrid");
    grid.innerHTML = book.tests.map(t => {
      const { answered, correct, total, score5 } = computeTestScore(book, t);
      const submitted = isTestSubmitted(book.id, t.id);
      let sub = `Paper 2 · Listening · 25 câu`;
      if (submitted) {
        sub = `Điểm: ${score5}/5 (${correct}/${total} câu)`;
      } else if (answered > 0) {
        sub = `Đã trả lời ${answered}/${total} câu`;
      }
      return `
        <button class="test-card ${t.id === state.testId ? "active" : ""}" data-test="${t.id}">
          <div class="test-card-title">${escapeHtml(t.title)}</div>
          <div class="test-card-sub">${escapeHtml(sub)}</div>
        </button>
      `;
    }).join("");

    grid.querySelectorAll(".test-card").forEach(btn => {
      btn.addEventListener("click", () => {
        state.testId = btn.dataset.test;
        state.partId = "part1";
        resetTimer();
        savePersisted();
        renderAll();
      });
    });
  }

  function renderModePills() {
    const submitted = isTestSubmitted();
    const isAdmin = state.auth.username === ADMIN_USER;
    document.querySelectorAll(".admin-only-nav").forEach(el => {
      el.style.display = isAdmin ? "" : "none";
    });
    if (!isAdmin && state.mode === "admin") {
      state.mode = "practice";
    }
    if (!submitted && state.mode === "answerkey") {
      state.mode = "practice";
    }
    document.querySelectorAll("#modePills .mode-pill").forEach(pill => {
      const isKey = pill.dataset.mode === "answerkey";
      pill.disabled = isKey && !submitted;
      pill.title = isKey && !submitted ? "Hãy làm và nộp bài đề này trước khi xem đáp án" : "";
      pill.classList.toggle("active", pill.dataset.mode === state.mode);
    });
    document.querySelectorAll(".nav-item[data-nav]").forEach(item => {
      const isKey = item.dataset.nav === "answerkey";
      item.classList.toggle("is-locked", isKey && !submitted);
      item.title = isKey && !submitted ? "Hãy làm và nộp bài đề này trước khi xem đáp án" : "";
      item.classList.toggle("active", item.dataset.nav === state.mode);
    });
  }

  function applyTheme() {
    document.body.setAttribute("data-theme", state.theme);
    document.body.classList.toggle("rail-collapsed", Boolean(state.railCollapsed));
  }

  function toggleManualCorrect(qNum) {
    const manual = getTestManualCorrect();
    const qStr = String(qNum);
    manual[qStr] = !manual[qStr];
    if (!manual[qStr]) delete manual[qStr];
    savePersisted();
    renderAll();
  }

  function renderResultSummaryCard() {
    const container = document.getElementById("resultSummaryContainer");
    if (!isTestSubmitted() || state.mode !== "practice") {
      container.innerHTML = "";
      return;
    }

    const book = getCurrentBook();
    const test = getCurrentTest();
    const ans = getTestAnswers();
    const manual = getTestManualCorrect();
    const { answered, correct, total, score5 } = computeTestScore(book, test);

    const rowsHtml = Array.from({ length: 25 }, (_, i) => {
      const q = i + 1;
      const qStr = String(q);
      const userVal = ans[qStr] || "";
      const keyVal = test.keys[qStr] || "";
      const autoOk = userVal ? isAnswerCorrect(q, userVal, keyVal) : false;
      const isManual = Boolean(manual[qStr]);
      const ok = autoOk || isManual;
      return `
        <tr>
          <td><strong>${q}</strong></td>
          <td>${userVal ? escapeHtml(userVal) : "<span style='color:var(--text-light)'>—</span>"}</td>
          <td><strong>${escapeHtml(keyVal)}</strong></td>
          <td>
            <div class="result-cell-actions">
              <span style="font-weight:700;color:${ok ? "#1e6b43" : "var(--danger)"}">${ok ? (isManual && !autoOk ? "Đúng (tự chấm)" : "Đúng") : "Sai"}</span>
              ${!autoOk ? `<button type="button" class="btn-manual-ok ${isManual ? "active" : ""}" data-manual-ok="${q}">${isManual ? "✓ Đã tính đúng" : "Đúng"}</button>` : ""}
            </div>
          </td>
        </tr>
      `;
    }).join("");

    container.innerHTML = `
      <div class="result-summary-card">
        <h3 class="result-summary-title">${escapeHtml(book.title)} · ${escapeHtml(test.title)} · Đúng ${correct}/${total} câu (${score5}/5 điểm)</h3>
        <p class="result-summary-sub">Đã hoàn thành bài thi Paper 2 Listening. Bạn có thể tua và nghe lại audio hoặc bấm nút "Đúng" để tự chấm bổ sung.</p>
        ${renderPieChartHtml(answered, correct, total)}
        <button class="btn btn-outline" id="btnOpenFullKey" type="button">Xem đáp án và Test Key mẫu gốc</button>
        <div>
          <button class="result-table-toggle" id="btnToggleResultTable" type="button">
            ${state.resultTableOpen ? "▼" : "▶"} Xem đúng / sai từng câu
          </button>
        </div>
        ${state.resultTableOpen ? `
          <div class="result-table-wrap">
            <table class="guide-table" style="margin-top:0;">
              <thead>
                <tr>
                  <th>Câu</th>
                  <th>Bài làm của bạn</th>
                  <th>Đáp án gốc</th>
                  <th>Kết quả</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        ` : ""}
      </div>
    `;

    document.getElementById("btnOpenFullKey").addEventListener("click", () => {
      state.mode = "answerkey";
      renderAll();
    });
    document.getElementById("btnToggleResultTable").addEventListener("click", () => {
      state.resultTableOpen = !state.resultTableOpen;
      renderResultSummaryCard();
    });
    container.querySelectorAll(".btn-manual-ok[data-manual-ok]").forEach(btn => {
      btn.addEventListener("click", () => {
        toggleManualCorrect(btn.dataset.manualOk);
      });
    });
  }

  // Answer & Flag handlers
  function setAnswer(qNum, val, sourceEl) {
    const k = testKey();
    const ans = getTestAnswers();
    const qStr = String(qNum);
    ans[qStr] = val;

    if (!state.answerHistory[k]) state.answerHistory[k] = {};
    if (!Array.isArray(state.answerHistory[k][qStr])) state.answerHistory[k][qStr] = [];
    const hist = state.answerHistory[k][qStr];
    const lastEntry = hist[hist.length - 1];
    if (!lastEntry || lastEntry.val !== val) {
      hist.push({ val, ts: Date.now() });
      if (hist.length > 10) hist.shift();
    }

    state.lastQuestion = Number(qNum);
    state.partId = `part${Math.ceil(Number(qNum) / 5)}`;
    state.inProgress = true;
    state.lastSeen = Date.now();
    touchTestMeta(k, false);
    savePersisted(false);
    syncQuestionUI(qNum, val, sourceEl);
    refreshProgressIndicators();
  }

  function toggleFlag(qNum) {
    const flags = getTestFlags();
    const key = String(qNum);
    flags[key] = !flags[key];
    savePersisted();

    document.querySelectorAll(`.flag-btn[data-flag="${qNum}"]`).forEach(btn => {
      btn.classList.toggle("flagged", Boolean(flags[key]));
    });
    refreshProgressIndicators();
  }

  function syncQuestionUI(qNum, val, sourceEl) {
    // Sync center MCQ/Part 1 buttons
    document.querySelectorAll(`.opt-btn-abc[data-q="${qNum}"], .opt-btn-row[data-q="${qNum}"]`).forEach(b => {
      b.classList.toggle("selected", b.dataset.val === val);
    });
    // Sync right answer-sheet pills
    document.querySelectorAll(`.sheet-pill[data-q="${qNum}"]`).forEach(p => {
      p.classList.toggle("selected", p.dataset.val === val);
    });
    // Sync Part 2 select
    document.querySelectorAll(`.match-select[data-q="${qNum}"]`).forEach(sel => {
      if (sel !== sourceEl) sel.value = val;
    });
    // Sync Part 4/5 text inputs
    document.querySelectorAll(`.form-input[data-q="${qNum}"], .sheet-input[data-q="${qNum}"]`).forEach(inp => {
      if (inp !== sourceEl) inp.value = val;
    });
  }

  function refreshProgressIndicators() {
    const book = getCurrentBook();
    const test = getCurrentTest();
    const ans = getTestAnswers();
    const flags = getTestFlags();
    const submitted = isTestSubmitted();

    // Active part count in right sheet
    const activeMeta = PARTS_META.find(p => p.id === state.partId) || PARTS_META[0];
    let activePartCnt = 0;
    for (let q = activeMeta.range[0]; q <= activeMeta.range[1]; q++) {
      if (ans[String(q)] && String(ans[String(q)]).trim() !== "") activePartCnt++;
    }
    const sheetCntEl = document.getElementById("sheetPartCount");
    if (sheetCntEl) sheetCntEl.textContent = `${activePartCnt}/5`;

    // Update 25-question mini grid
    for (let q = 1; q <= 25; q++) {
      const dot = document.querySelector(`.q-nav-dot[data-qnav="${q}"]`);
      if (!dot) continue;
      dot.classList.remove("answered", "correct", "wrong", "flagged");
      const val = ans[String(q)];
      const hasVal = val && String(val).trim() !== "";
      const isFlagged = Boolean(flags[String(q)]);

      if (isFlagged) {
        dot.classList.add("flagged");
      } else if (submitted) {
        dot.classList.add(isQuestionCorrect(q, val, test.keys[String(q)]) ? "correct" : "wrong");
      } else if (hasVal) {
        dot.classList.add("answered");
      }
    }

    // Update test card subtitle
    const { answered, correct, total, score5 } = computeTestScore(book, test);
    const activeCardSub = document.querySelector(`.test-card[data-test="${test.id}"] .test-card-sub`);
    if (activeCardSub) {
      if (submitted) {
        activeCardSub.textContent = `Điểm: ${score5}/5 (${correct}/${total} câu)`;
      } else if (answered > 0) {
        activeCardSub.textContent = `Đã trả lời ${answered}/${total} câu`;
      } else {
        activeCardSub.textContent = `Paper 2 · Listening · 25 câu`;
      }
    }

    const totalAnsweredEl = document.getElementById("qNavAnsweredCount");
    if (totalAnsweredEl) totalAnsweredEl.textContent = `${answered}/25`;
  }

  function renderFlagButton(qNum, flags) {
    const isFlagged = Boolean(flags[String(qNum)]);
    return `<button type="button" class="flag-btn ${isFlagged ? "flagged" : ""}" data-flag="${qNum}" title="Đánh dấu cờ vàng để kiểm tra lại">${FLAG_SVG}</button>`;
  }

  // Render Parts (Center Column)
  function renderPart1(part, ans, keys, flags, submitted) {
    const ex = part.example;
    let html = `<div class="instruction-box">${escapeHtml(part.instruction)}</div>`;

    if (ex) {
      html += `
        <div class="example-box">
          <span class="example-badge">EXAMPLE · ĐÁP ÁN MẪU: ${escapeHtml(ex.answer)}</span>
          <div class="q-title"><span class="q-num">0</span>${escapeHtml(ex.question)}</div>
          ${ex.img ? `<div class="q-img-wrap"><img src="${escapeHtml(ex.img)}" alt="Example" class="zoomable-img" data-title="Example · ${escapeHtml(ex.question)}" /></div>` : ""}
        </div>
      `;
    }

    html += `<div class="q-list">`;
    for (const q of part.questions) {
      const qStr = String(q.num);
      const userVal = ans[qStr] || "";
      const keyVal = keys[qStr] || "";
      const ok = submitted && isQuestionCorrect(q.num, userVal, keyVal);
      const cardCls = submitted ? (ok ? "is-correct" : "is-wrong") : "";

      html += `
        <div class="q-card ${cardCls}" id="question-${q.num}">
          <div class="q-head">
            <div class="q-title"><span class="q-num">${q.num}</span>${escapeHtml(q.question)}</div>
            ${renderFlagButton(q.num, flags)}
          </div>
          ${q.img ? `<div class="q-img-wrap"><img src="${escapeHtml(q.img)}" alt="Question ${q.num}" class="zoomable-img" data-title="Question ${q.num} · ${escapeHtml(q.question)}" /></div>` : ""}
          <div class="opt-row-abc">
            ${["A", "B", "C"].map(letter => {
              let cls = "";
              if (submitted) {
                if (letter === keyVal) cls = "ans-right";
                else if (letter === userVal && letter !== keyVal) cls = "ans-wrong";
              } else if (userVal === letter) {
                cls = "selected";
              }
              return `<button type="button" class="opt-btn-abc ${cls}" data-q="${q.num}" data-val="${letter}" ${submitted ? "disabled" : ""}>${letter}</button>`;
            }).join("")}
          </div>
          ${submitted ? `<div class="q-feedback ${ok ? "ok" : "err"}">${ok ? "✓ Chính xác" : `✗ Sai · Đáp án đúng: ${escapeHtml(keyVal)}`}</div>` : ""}
        </div>
      `;
    }
    html += `</div>`;
    return html;
  }

  function renderPart2(part, ans, keys, flags, submitted) {
    const ex = part.example;
    let html = `<div class="instruction-box">${escapeHtml(part.instruction)}</div>`;

    if (ex) {
      html += `
        <div class="example-box">
          <span class="example-badge">EXAMPLE</span>
          <div class="q-title"><span class="q-num">0</span>${escapeHtml(ex.item)} → <strong>${escapeHtml(ex.answer)}</strong></div>
        </div>
      `;
    }

    html += `<div class="part2-grid">`;
    html += `<div class="part2-col"><div class="part2-col-title">${escapeHtml(part.list_title_left || "ITEMS")}</div>`;
    for (const item of part.items) {
      const qStr = String(item.num);
      const userVal = ans[qStr] || "";
      const keyVal = keys[qStr] || "";
      const ok = submitted && isQuestionCorrect(item.num, userVal, keyVal);
      const rowCls = submitted ? (ok ? "is-correct" : "is-wrong") : "";

      html += `
        <div class="match-row ${rowCls}" id="question-${item.num}">
          <div>
            <span class="q-num">${item.num}</span>
            <strong>${escapeHtml(item.label)}</strong>
            ${submitted ? `<div class="q-feedback ${ok ? "ok" : "err"}">${ok ? "✓ Đúng" : `✗ Đáp án: ${escapeHtml(keyVal)}`}</div>` : ""}
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <select class="match-select" data-q="${item.num}" ${submitted ? "disabled" : ""}>
              <option value="">-- Chọn A–H --</option>
              ${part.options.map(opt => `<option value="${opt.letter}" ${userVal === opt.letter ? "selected" : ""}>${opt.letter} · ${escapeHtml(opt.label)}</option>`).join("")}
            </select>
            ${renderFlagButton(item.num, flags)}
          </div>
        </div>
      `;
    }
    html += `</div>`;

    html += `<div class="part2-col"><div class="part2-col-title">${escapeHtml(part.list_title_right || "OPTIONS")}</div>`;
    for (const opt of part.options) {
      html += `
        <div class="part2-opt-item">
          <span class="opt-letter">${escapeHtml(opt.letter)}</span>
          <span>${escapeHtml(opt.label)}</span>
        </div>
      `;
    }
    html += `</div></div>`;
    return html;
  }

  function renderPart3(part, ans, keys, flags, submitted) {
    const ex = part.example;
    let html = `<div class="instruction-box">${escapeHtml(part.instruction)}</div>`;

    if (ex) {
      html += `
        <div class="example-box">
          <span class="example-badge">EXAMPLE · ĐÁP ÁN MẪU: ${escapeHtml(ex.answer)}</span>
          <div class="q-title" style="margin-bottom:8px;"><span class="q-num">0</span>${escapeHtml(ex.question)}</div>
          <div class="opt-col-list">
            ${["A", "B", "C"].map(l => `
              <div class="opt-btn-row ${ex.answer === l ? "ans-right" : ""}" style="cursor:default;">
                <span class="opt-letter">${l}</span>
                <span>${escapeHtml(ex.options[l] || "")}</span>
              </div>
            `).join("")}
          </div>
        </div>
      `;
    }

    html += `<div class="q-list">`;
    for (const q of part.questions) {
      const qStr = String(q.num);
      const userVal = ans[qStr] || "";
      const keyVal = keys[qStr] || "";
      const ok = submitted && isQuestionCorrect(q.num, userVal, keyVal);
      const cardCls = submitted ? (ok ? "is-correct" : "is-wrong") : "";

      html += `
        <div class="q-card ${cardCls}" id="question-${q.num}">
          <div class="q-head">
            <div class="q-title"><span class="q-num">${q.num}</span>${escapeHtml(q.question)}</div>
            ${renderFlagButton(q.num, flags)}
          </div>
          <div class="opt-col-list">
            ${["A", "B", "C"].map(letter => {
              let cls = "";
              if (submitted) {
                if (letter === keyVal) cls = "ans-right";
                else if (letter === userVal && letter !== keyVal) cls = "ans-wrong";
              } else if (userVal === letter) {
                cls = "selected";
              }
              return `
                <button type="button" class="opt-btn-row ${cls}" data-q="${q.num}" data-val="${letter}" ${submitted ? "disabled" : ""}>
                  <span class="opt-letter">${letter}</span>
                  <span>${escapeHtml(q.options[letter] || "")}</span>
                </button>
              `;
            }).join("")}
          </div>
          ${submitted ? `<div class="q-feedback ${ok ? "ok" : "err"}">${ok ? "✓ Chính xác" : `✗ Sai · Đáp án đúng: ${escapeHtml(keyVal)}`}</div>` : ""}
        </div>
      `;
    }
    html += `</div>`;
    return html;
  }

  function renderPartForm(part, ans, keys, flags, submitted) {
    let html = `<div class="instruction-box">${escapeHtml(part.instruction)}</div>`;
    html += `<div class="form-paper">`;
    if (part.form_title) {
      html += `<h3 class="form-paper-title">${escapeHtml(part.form_title)}</h3>`;
    }

    for (const row of part.form_rows) {
      if (row.num === null || row.num === undefined) {
        html += `
          <div class="form-row">
            <div class="form-row-label">${escapeHtml(row.label)}</div>
            <div class="form-row-value">
              <span class="form-static-val">${escapeHtml(row.value || "")}</span>
            </div>
          </div>
        `;
      } else {
        const qStr = String(row.num);
        const userVal = ans[qStr] || "";
        const keyVal = keys[qStr] || "";
        const ok = submitted && isQuestionCorrect(row.num, userVal, keyVal);
        const inpCls = submitted ? (ok ? "is-correct" : "is-wrong") : "";

        html += `
          <div class="form-row" id="question-${row.num}">
            <div class="form-row-label">
              <span class="q-num">${row.num}</span>${escapeHtml(row.label)}
            </div>
            <div>
              <div class="form-row-value">
                ${row.prefix ? `<span>${escapeHtml(row.prefix)}</span>` : ""}
                <input
                  type="text"
                  class="form-input ${inpCls}"
                  data-q="${row.num}"
                  value="${escapeHtml(userVal)}"
                  placeholder="Nhập câu trả lời..."
                  ${submitted ? "readonly" : ""}
                />
                ${row.suffix ? `<span>${escapeHtml(row.suffix)}</span>` : ""}
                ${renderFlagButton(row.num, flags)}
              </div>
              ${submitted ? `<div class="q-feedback ${ok ? "ok" : "err"}">${ok ? "✓ Chính xác" : `✗ Đáp án: ${escapeHtml(keyVal)}`}</div>` : ""}
            </div>
          </div>
        `;
      }
    }
    html += `</div>`;
    return html;
  }

  // Right-hand "Bài làm của bạn" panel (matching screenshot)
  function renderRightAnswerSheet(activePartMeta, ans, flags, keys, submitted, answeredTotal) {
    let activePartCnt = 0;
    for (let q = activePartMeta.range[0]; q <= activePartMeta.range[1]; q++) {
      if (ans[String(q)] && String(ans[String(q)]).trim() !== "") activePartCnt++;
    }

    let rowsHtml = "";
    for (let q = activePartMeta.range[0]; q <= activePartMeta.range[1]; q++) {
      const qStr = String(q);
      const userVal = ans[qStr] || "";
      const keyVal = keys[qStr] || "";

      if (state.partId === "part1" || state.partId === "part3") {
        rowsHtml += `
          <div class="sheet-row">
            <span class="sheet-row-num">${q}</span>
            <div class="sheet-pills">
              ${["A", "B", "C"].map(letter => {
                let cls = "";
                if (submitted) {
                  if (letter === keyVal) cls = "ans-right";
                  else if (letter === userVal && letter !== keyVal) cls = "ans-wrong";
                } else if (userVal === letter) {
                  cls = "selected";
                }
                return `<button type="button" class="sheet-pill ${cls}" data-q="${q}" data-val="${letter}" ${submitted ? "disabled" : ""}>${letter}</button>`;
              }).join("")}
            </div>
            ${renderFlagButton(q, flags)}
          </div>
        `;
      } else if (state.partId === "part2") {
        rowsHtml += `
          <div class="sheet-row">
            <span class="sheet-row-num">${q}</span>
            <div class="sheet-pills">
              ${["A", "B", "C", "D", "E", "F", "G", "H"].map(letter => {
                let cls = "";
                if (submitted) {
                  if (letter === keyVal) cls = "ans-right";
                  else if (letter === userVal && letter !== keyVal) cls = "ans-wrong";
                } else if (userVal === letter) {
                  cls = "selected";
                }
                return `<button type="button" class="sheet-pill ${cls}" data-q="${q}" data-val="${letter}" ${submitted ? "disabled" : ""}>${letter}</button>`;
              }).join("")}
            </div>
            ${renderFlagButton(q, flags)}
          </div>
        `;
      } else {
        rowsHtml += `
          <div class="sheet-row">
            <span class="sheet-row-num">${q}</span>
            <input type="text" class="sheet-input" data-q="${q}" value="${escapeHtml(userVal)}" placeholder="Câu ${q}..." ${submitted ? "readonly" : ""} />
            ${renderFlagButton(q, flags)}
          </div>
        `;
      }
    }

    const partIdx = PARTS_META.findIndex(p => p.id === state.partId);
    const isLastPart = partIdx === PARTS_META.length - 1;

    return `
      <aside class="answer-sheet-card">
        <div class="sheet-header">
          <span class="sheet-title">Bài làm của bạn</span>
          <span class="sheet-count" id="sheetPartCount">${activePartCnt}/5</span>
        </div>

        <div class="sheet-rows">${rowsHtml}</div>

        <button class="btn btn-primary" id="btnSubmitPart" type="button" style="width:100%;" ${submitted ? "disabled" : ""}>
          ${submitted ? "Đã nộp bài" : (isLastPart ? "Nộp bài & Chấm điểm" : "Gửi bài Part này")}
        </button>

        <div class="q-nav-box">
          <div class="q-nav-title">
            <span>TIẾN ĐỘ 25 CÂU</span>
            <span id="qNavAnsweredCount">${answeredTotal}/25</span>
          </div>
          <div class="q-nav-grid">
            ${Array.from({ length: 25 }, (_, i) => {
              const q = i + 1;
              const u = ans[String(q)];
              const isFlagged = Boolean(flags[String(q)]);
              let cls = "";
              if (isFlagged) cls = "flagged";
              else if (submitted) cls = isQuestionCorrect(q, u, keys[String(q)]) ? "correct" : "wrong";
              else if (u && String(u).trim() !== "") cls = "answered";
              return `<button type="button" class="q-nav-dot ${cls}" data-qnav="${q}">${q}</button>`;
            }).join("")}
          </div>
        </div>

        <p class="practice-hint" style="margin-top:10px;">
          Nhấn icon cờ vàng để đánh dấu câu cần kiểm tra lại (ô số sẽ chuyển màu vàng).
        </p>
      </aside>
    `;
  }

  function renderPracticeWorkspace() {
    const book = getCurrentBook();
    const test = getCurrentTest();
    const ans = getTestAnswers();
    const flags = getTestFlags();
    const submitted = isTestSubmitted();
    const { answered } = computeTestScore(book, test);

    const activePartMeta = PARTS_META.find(p => p.id === state.partId) || PARTS_META[0];
    const partIdx = PARTS_META.findIndex(p => p.id === state.partId);
    const partData = test.paper2[state.partId];

    let partHtml = "";
    if (state.partId === "part1") partHtml = renderPart1(partData, ans, test.keys, flags, submitted);
    else if (state.partId === "part2") partHtml = renderPart2(partData, ans, test.keys, flags, submitted);
    else if (state.partId === "part3") partHtml = renderPart3(partData, ans, test.keys, flags, submitted);
    else partHtml = renderPartForm(partData, ans, test.keys, flags, submitted);

    const sidebarHtml = `
      <aside class="sidebar-card">
        <div class="sidebar-heading">CHỌN PHẦN</div>
        <div class="part-list">
          ${PARTS_META.map(pm => `
            <button class="part-item ${pm.id === state.partId ? "active" : ""}" data-part="${pm.id}">
              <span>${pm.label} · ${pm.range[0]}–${pm.range[1]}</span>
              <span class="part-item-sub">${pm.sub.split("·")[1]?.trim() || ""}</span>
            </button>
          `).join("")}
        </div>
        <div class="sidebar-note">
          Chọn từng phần bên trên để xem câu hỏi và ghi đáp án. Bài làm được lưu tự động trên trình duyệt.
        </div>
      </aside>
    `;

    const viewerHtml = `
      <div class="viewer-card">
        <div class="viewer-header">
          <span class="viewer-title">${escapeHtml(book.title)} · ${escapeHtml(test.title)} · ${activePartMeta.label}</span>
          <span class="viewer-title">${activePartMeta.sub}</span>
        </div>
        <div class="part-body">
          ${partHtml}
          <div class="part-footer-nav">
            <button class="btn btn-outline" id="btnPrevPart" type="button" ${partIdx === 0 ? "disabled" : ""}>← Phần trước</button>
            <button class="btn btn-primary" id="btnNextPart" type="button" ${partIdx === PARTS_META.length - 1 ? "disabled" : ""}>Phần tiếp →</button>
          </div>
        </div>
      </div>
    `;

    const rightSheetHtml = renderRightAnswerSheet(activePartMeta, ans, flags, test.keys, submitted, answered);

    document.getElementById("mainContent").innerHTML = `
      <div class="listening-workspace-3col">
        ${sidebarHtml}
        ${viewerHtml}
        ${rightSheetHtml}
      </div>
    `;

    bindWorkspaceEvents();
  }

  function renderAnswerKeyView() {
    const book = getCurrentBook();
    const test = getCurrentTest();
    const ans = getTestAnswers();
    const manual = getTestManualCorrect();
    const { answered, correct, total, score5 } = computeTestScore(book, test);

    const rowsHtml = Array.from({ length: 25 }, (_, i) => {
      const q = i + 1;
      const qStr = String(q);
      const partIdx = Math.ceil(q / 5);
      const userVal = ans[qStr] || "";
      const keyVal = test.keys[qStr] || "";
      const autoOk = userVal ? isAnswerCorrect(q, userVal, keyVal) : false;
      const isManual = Boolean(manual[qStr]);
      const ok = autoOk || isManual;
      const statusText = !userVal && !isManual ? "Chưa làm" : (ok ? (isManual && !autoOk ? "✓ Đúng (tự chấm)" : "✓ Đúng") : "✗ Sai");
      const statusColor = !userVal && !isManual ? "var(--text-muted)" : (ok ? "#1e6b43" : "var(--danger)");

      return `
        <tr>
          <td><strong>Câu ${q}</strong></td>
          <td>Part ${partIdx}</td>
          <td>${userVal ? escapeHtml(userVal) : "<span style='color:var(--text-light)'>—</span>"}</td>
          <td><strong>${escapeHtml(keyVal)}</strong></td>
          <td>
            <div class="result-cell-actions">
              <span style="font-weight:700;color:${statusColor}">${statusText}</span>
              ${!autoOk ? `<button type="button" class="btn-manual-ok ${isManual ? "active" : ""}" data-manual-ok="${q}">${isManual ? "✓ Đã tính đúng" : "Đúng"}</button>` : ""}
            </div>
          </td>
        </tr>
      `;
    }).join("");

    const keyImgSection = test.keyImg ? `
      <div class="test-key-img-card">
        <h3 class="section-heading" style="margin:0 0 4px;">Test Key mẫu gốc (${escapeHtml(book.title)} · ${escapeHtml(test.title)})</h3>
        <p style="font-size:13px;color:var(--text-muted);margin:0;">Trang đáp án chính thức trích xuất từ sách Cambridge KET gốc (nhấn vào ảnh để phóng to).</p>
        <div class="test-key-img-wrap">
          <img src="${escapeHtml(test.keyImg)}" alt="Test Key ${escapeHtml(test.title)}" class="zoomable-img" data-title="Test Key gốc · ${escapeHtml(book.title)} · ${escapeHtml(test.title)}" />
        </div>
      </div>
    ` : "";

    document.getElementById("mainContent").innerHTML = `
      <div class="guide-card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
          <div>
            <h2 class="section-heading" style="margin:0 0 4px;">Đáp án chính thức · ${escapeHtml(book.title)} · ${escapeHtml(test.title)}</h2>
            <div style="font-size:13px;color:var(--text-muted);">
              Đã trả lời: <strong>${answered}/${total}</strong> · Số câu đúng: <strong>${correct}/${total}</strong> (${Math.round((correct / total) * 100)}%) · Số điểm: <strong>${score5}/5</strong>
            </div>
          </div>
          <button class="btn btn-primary" id="btnBackToPractice" type="button">Quay lại làm bài</button>
        </div>
        ${renderPieChartHtml(answered, correct, total)}
        <table class="guide-table">
          <thead>
            <tr>
              <th>Câu</th>
              <th>Phần</th>
              <th>Bài làm của bạn</th>
              <th>Đáp án gốc</th>
              <th>Kết quả</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
        ${keyImgSection}
      </div>
    `;

    document.getElementById("btnBackToPractice").addEventListener("click", () => {
      state.mode = "practice";
      renderAll();
    });

    document.querySelectorAll(".btn-manual-ok[data-manual-ok]").forEach(btn => {
      btn.addEventListener("click", () => {
        toggleManualCorrect(btn.dataset.manualOk);
      });
    });

    document.querySelectorAll(".zoomable-img").forEach(img => {
      img.addEventListener("click", () => {
        document.getElementById("zoomTitle").textContent = img.dataset.title || "Test Key gốc";
        document.getElementById("zoomImg").src = img.src;
        document.getElementById("zoomModal").classList.add("open");
      });
    });
  }

  function lockCurrentTest() {
    if (!isTestSubmitted()) return;
    const k = testKey();
    state.lockedTests[k] = true;
    savePersisted(true);
    renderTimer();
  }

  function playCelebrationSound(level) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const notes = level === "all"
        ? [523.25, 659.25, 783.99, 1046.5, 1318.51]
        : level === "cup"
          ? [523.25, 659.25, 783.99, 1046.5]
          : [523.25, 659.25, 783.99];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, now + idx * 0.11);
        gain.gain.setValueAtTime(0.001, now + idx * 0.11);
        gain.gain.exponentialRampToValueAtTime(0.16, now + idx * 0.11 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.11);
        osc.stop(now + idx * 0.11 + 0.38);
      });
      setTimeout(() => ctx.close().catch(() => {}), 1400);
    } catch {}
  }

  function launchConfetti(level) {
    const canvas = document.getElementById("confettiCanvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    canvas.classList.add("active");

    const colors = ["#1B4D3E", "#2D7A5E", "#C99B3B", "#EAB308", "#EF4444", "#3B82F6", "#10B981"];
    const count = level === "all" ? 180 : level === "cup" ? 130 : 85;
    const particles = Array.from({ length: count }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * -canvas.height * 0.5 - 20,
      w: 6 + Math.random() * 6,
      h: 8 + Math.random() * 8,
      vx: (Math.random() - 0.5) * 4,
      vy: 2.5 + Math.random() * 4,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.2,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));

    const start = performance.now();
    const duration = level === "all" ? 3800 : level === "cup" ? 3000 : 2300;
    function frame(now) {
      const elapsed = now - start;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      particles.forEach(p => {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vrot;
        p.vy += 0.04;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = Math.max(0, 1 - elapsed / duration);
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      });
      if (elapsed < duration) {
        requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        canvas.classList.remove("active");
      }
    }
    requestAnimationFrame(frame);
  }

  function triggerCelebration(book, test, correct, score5) {
    const totalTests = DATA.books.reduce((acc, b) => acc + b.tests.length, 0);
    const totalSubmitted = DATA.books.reduce(
      (acc, b) => acc + b.tests.filter(t => Boolean(state.submitted[testKey(b.id, t.id)])).length,
      0
    );
    const cupSubmitted = book.tests.filter(t => Boolean(state.submitted[testKey(book.id, t.id)])).length;

    let level = "test";
    let icon = "🎉";
    let tag = "HOÀN THÀNH BÀI THI";
    let title = `Chúc mừng bạn đã hoàn thành ${test.title}!`;
    let desc = `Bạn vừa hoàn thành xong ${book.title} · ${test.title}. Tiếp tục phát huy nhé!`;

    if (totalSubmitted >= totalTests) {
      level = "all";
      icon = "👑";
      tag = "CHINH PHỤC TOÀN BỘ 16 ĐỀ";
      title = "Chúc mừng bạn đã hoàn thành Ôn luyện Listening Cup 1 – 4!";
      desc = `Xuất sắc! Bạn đã hoàn thành toàn bộ ${totalTests}/${totalTests} đề thi Listening của cả 4 bộ Cambridge KET CUP 1–4.`;
    } else if (cupSubmitted >= book.tests.length) {
      level = "cup";
      icon = "🏆";
      tag = `HOÀN THÀNH ${book.title.toUpperCase()}`;
      title = `Chúc mừng bạn đã hoàn thành 4 bài của ${book.title}!`;
      desc = `Tuyệt vời! Bạn đã hoàn thành trọn vẹn cả ${book.tests.length}/${book.tests.length} bài thi trong ${book.title}.`;
    }

    const modal = document.getElementById("celebrationModal");
    const card = document.getElementById("celebrationCard");
    if (!modal || !card) return;
    card.classList.remove("is-cup", "is-all");
    if (level === "cup") card.classList.add("is-cup");
    if (level === "all") card.classList.add("is-all");

    document.getElementById("celebrationIcon").textContent = icon;
    document.getElementById("celebrationTag").textContent = tag;
    document.getElementById("celebrationTitle").textContent = title;
    document.getElementById("celebrationDesc").textContent = desc;
    document.getElementById("celebrationScorePill").textContent = `Kết quả: ${correct}/25 câu · ${score5}/5 điểm`;

    modal.classList.add("open");
    playCelebrationSound(level);
    launchConfetti(level);
  }

  function submitCurrentTest() {
    clearInterval(timerInterval);
    state.timerRunning = false;
    state.inProgress = false;
    const k = testKey();
    state.submitted[k] = true;
    state.remainingTimes[k] = state.timerSeconds;
    state.resultTableOpen = true;
    touchTestMeta(k, true);

    const audioEl = document.getElementById("audioPlayer");
    if (audioEl) {
      audioEl.pause();
      audioEl.currentTime = 0;
    }

    savePersisted(true);
    renderAll();

    const book = getCurrentBook();
    const test = getCurrentTest();
    const stats = getTestStats(book.id, test.id);
    const score5 = formatScore5(stats.correct, 25);
    triggerCelebration(book, test, stats.correct, score5);
    window.scrollTo({ top: 380, behavior: "smooth" });
  }

  function resetCurrentTest() {
    if (isTestLocked()) return;
    const k = testKey();
    const test = getCurrentTest();
    delete state.answers[k];
    delete state.answerHistory[k];
    delete state.flagged[k];
    delete state.manualCorrect[k];
    delete state.submitted[k];
    delete state.remainingTimes[k];
    delete state.testMeta[k];

    if (test.audio.mode === "single") {
      delete state.playedAudios[test.audio.src];
    } else {
      Object.values(test.audio.tracks).forEach(src => delete state.playedAudios[src]);
    }

    const audioEl = document.getElementById("audioPlayer");
    audioEl.pause();
    audioEl.currentTime = 0;
    lastValidAudioTime = 0;

    state.mode = "practice";
    state.inProgress = false;
    state.lastQuestion = null;
    resetTimer();
    savePersisted(true);
    renderAll();
  }

  function bindWorkspaceEvents() {
    const submitted = isTestSubmitted();

    // Part navigation
    document.querySelectorAll(".part-item").forEach(btn => {
      btn.addEventListener("click", () => {
        state.partId = btn.dataset.part;
        updateAudioBar();
        renderPracticeWorkspace();
      });
    });

    // Mini 25-question nav
    document.querySelectorAll(".q-nav-dot").forEach(dot => {
      dot.addEventListener("click", () => {
        const q = Number(dot.dataset.qnav);
        const targetPart = `part${Math.ceil(q / 5)}`;
        if (state.partId !== targetPart) {
          state.partId = targetPart;
          updateAudioBar();
          renderPracticeWorkspace();
        }
        const el = document.getElementById(`question-${q}`);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    });

    // Prev/Next Part
    const partIdx = PARTS_META.findIndex(p => p.id === state.partId);
    const prevBtn = document.getElementById("btnPrevPart");
    const nextBtn = document.getElementById("btnNextPart");
    if (prevBtn && partIdx > 0) {
      prevBtn.addEventListener("click", () => {
        state.partId = PARTS_META[partIdx - 1].id;
        updateAudioBar();
        renderPracticeWorkspace();
        window.scrollTo({ top: 360, behavior: "smooth" });
      });
    }
    if (nextBtn && partIdx < PARTS_META.length - 1) {
      nextBtn.addEventListener("click", () => {
        state.partId = PARTS_META[partIdx + 1].id;
        updateAudioBar();
        renderPracticeWorkspace();
        window.scrollTo({ top: 360, behavior: "smooth" });
      });
    }

    // Right-panel submit part / submit test
    const submitPartBtn = document.getElementById("btnSubmitPart");
    if (submitPartBtn) {
      submitPartBtn.addEventListener("click", () => {
        if (submitted) return;
        if (partIdx < PARTS_META.length - 1) {
          state.partId = PARTS_META[partIdx + 1].id;
          updateAudioBar();
          renderPracticeWorkspace();
        } else {
          submitCurrentTest();
        }
      });
    }

    // Yellow flag toggles
    document.querySelectorAll(".flag-btn[data-flag]").forEach(btn => {
      btn.addEventListener("click", () => {
        toggleFlag(btn.dataset.flag);
      });
    });

    // Zoomable images
    document.querySelectorAll(".zoomable-img").forEach(img => {
      img.addEventListener("click", () => {
        document.getElementById("zoomTitle").textContent = img.dataset.title || "Hình gốc";
        document.getElementById("zoomImg").src = img.src;
        document.getElementById("zoomModal").classList.add("open");
      });
    });

    if (submitted) return;

    // Part 1 & Part 3 center buttons + right-sheet pills (Part 1, 2, 3)
    document.querySelectorAll(".opt-btn-abc[data-q], .opt-btn-row[data-q], .sheet-pill[data-q]").forEach(btn => {
      btn.addEventListener("click", () => {
        setAnswer(btn.dataset.q, btn.dataset.val, btn);
      });
    });

    // Part 2 select
    document.querySelectorAll(".match-select").forEach(sel => {
      sel.addEventListener("change", () => {
        setAnswer(sel.dataset.q, sel.value, sel);
      });
    });

    // Part 4 & 5 text inputs (center + right-sheet)
    document.querySelectorAll(".form-input[data-q], .sheet-input[data-q]").forEach(inp => {
      inp.addEventListener("input", () => {
        setAnswer(inp.dataset.q, inp.value, inp);
      });
    });
  }

  function renderPreExamGate() {
    const book = getCurrentBook();
    const test = getCurrentTest();
    document.getElementById("mainContent").innerHTML = `
      <div class="guide-card pre-exam-card">
        <h2 class="pre-exam-title">${escapeHtml(book.title)} · ${escapeHtml(test.title)} · Paper 2 Listening</h2>
        <p class="pre-exam-desc">
          Giao diện làm bài đang được ẩn trước khi bắt đầu. Ấn <strong>Bắt đầu làm bài</strong> và xác nhận quy chế để mở đề thi, tự động vào chế độ toàn màn hình và phát audio.
        </p>
        <button class="btn btn-primary" id="btnPreExamStart" type="button">Bắt đầu làm bài</button>
      </div>
    `;
    document.getElementById("btnPreExamStart").addEventListener("click", toggleTimer);
  }

  function renderSmallDonutSvg(ratio, centerText, subText, color) {
    const r = 46;
    const c = 2 * Math.PI * r;
    const len = Math.max(0, Math.min(1, ratio)) * c;
    return `
      <div class="pie-chart-box" style="width:116px;height:116px;">
        <svg class="pie-svg" viewBox="0 0 116 116" style="width:116px;height:116px;">
          <circle cx="58" cy="58" r="${r}" fill="none" stroke="rgba(27, 77, 62, 0.14)" stroke-width="14"></circle>
          ${len > 0 ? `<circle cx="58" cy="58" r="${r}" fill="none" stroke="${color}" stroke-width="14" stroke-dasharray="${len} ${c}" stroke-dashoffset="0" stroke-linecap="round"></circle>` : ""}
        </svg>
        <div class="pie-center">
          <span class="pie-center-score" style="font-size:18px;">${centerText}</span>
          <span class="pie-center-sub">${subText}</span>
        </div>
      </div>
    `;
  }

  function renderStatsView() {
    let totalSubmitted = 0;
    let totalCorrectAll = 0;
    const totalTests = DATA.books.reduce((acc, b) => acc + b.tests.length, 0);

    const bookCardsHtml = DATA.books.map(b => {
      let bDone = 0;
      let bCorrect = 0;
      const testStats = b.tests.map(t => {
        const sub = isTestSubmitted(b.id, t.id);
        const { answered, correct, total, score5 } = computeTestScore(b, t);
        if (sub) {
          bDone++;
          bCorrect += correct;
          totalSubmitted++;
          totalCorrectAll += correct;
        }
        return { t, sub, answered, correct, total, score5 };
      });

      const cupAvg5 = bDone > 0 ? formatScore5(bCorrect / bDone, 25) : "0";
      const barsHtml = testStats.map(({ t, sub, score5 }) => {
        const pctHeight = sub ? Math.max(8, Math.round((Number(score5) / 5) * 100)) : 0;
        return `
          <div class="cup-bar-col">
            <span class="cup-bar-val">${sub ? score5 : "—"}</span>
            <div class="cup-bar-track">
              <div class="cup-bar-fill ${sub ? "" : "empty"}" style="height:${pctHeight}%;"></div>
            </div>
            <span class="cup-bar-lbl">${escapeHtml(t.title.replace("Test ", "T"))}</span>
          </div>
        `;
      }).join("");

      const rows = testStats.map(({ t, sub, answered, correct, total, score5 }) => `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid var(--outline);font-size:13px;">
          <span><strong>${escapeHtml(t.title)}</strong></span>
          <span>${sub ? `<strong style="color:var(--emerald-dark)">${score5}/5 (${correct}/${total})</strong>` : (answered > 0 ? `Đang làm (${answered}/${total})` : "Chưa làm")}</span>
        </div>
      `).join("");

      return `
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:15px;color:var(--primary);">${escapeHtml(b.title)}</strong>
            <div style="display:flex;gap:6px;align-items:center;">
              <span class="pill pill-indigo">${bDone}/4 đề</span>
              <span class="pill" style="background:rgba(201,155,59,0.16);color:var(--gold-dark);">TB: ${cupAvg5}/5</span>
            </div>
          </div>
          <div class="cup-bar-chart" aria-label="Biểu đồ điểm ${escapeHtml(b.title)}">${barsHtml}</div>
          ${rows}
        </div>
      `;
    }).join("");

    const avgScore5 = totalSubmitted > 0 ? formatScore5(totalCorrectAll / totalSubmitted, 25) : "0";
    const pctTests = Math.round((totalSubmitted / totalTests) * 100);
    const pctScore5 = Math.round((Number(avgScore5) / 5) * 100);

    document.getElementById("mainContent").innerHTML = `
      <div class="guide-card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
          <div>
            <h2 class="section-heading" style="margin:0 0 4px;">Thống kê tiến độ ôn luyện KET · CUP 1–4</h2>
            <p style="margin:0;font-size:13px;color:var(--on-surface-muted);">
              Tổng hợp kết quả các đề Listening đã hoàn thành theo thang điểm 5.
            </p>
          </div>
          <button class="btn btn-primary" id="btnStatsToPractice" type="button">Quay lại Ôn luyện</button>
        </div>

        <div class="stats-overview-charts">
          <div class="stats-pie-card">
            ${renderSmallDonutSvg(totalSubmitted / totalTests, `${totalSubmitted}/${totalTests}`, `${pctTests}%`, "#1B4D3E")}
            <div class="stats-pie-info">
              <span class="stats-pie-title">Tiến độ hoàn thành</span>
              <span class="stats-pie-value">${totalSubmitted} / ${totalTests} đề</span>
              <span class="stats-pie-sub">Đã nộp &amp; chấm điểm (${pctTests}%)</span>
            </div>
          </div>
          <div class="stats-pie-card">
            ${renderSmallDonutSvg(Number(avgScore5) / 5, `${avgScore5}/5`, `${pctScore5}%`, "#2F855A")}
            <div class="stats-pie-info">
              <span class="stats-pie-title">Điểm trung bình (thang 5)</span>
              <span class="stats-pie-value">${avgScore5} / 5</span>
              <span class="stats-pie-sub">Tính trên ${totalSubmitted} đề đã hoàn thành</span>
            </div>
          </div>
        </div>

        <div class="stats-books-grid">${bookCardsHtml}</div>
      </div>
    `;
    document.getElementById("btnStatsToPractice").addEventListener("click", () => {
      state.mode = "practice";
      renderAll();
    });
  }

  function formatDateTime(ts) {
    if (!ts) return "Chưa hoạt động";
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())} · ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  }

  function computeRecordStats(record) {
    if (!record) {
      return {
        exists: false,
        submittedCount: 0,
        totalAnswered: 0,
        avgScore5: "0",
        presenceText: "Chưa đăng nhập",
        presenceType: "idle",
        activityText: "Chưa làm bài",
        activityType: "idle",
        updatedAt: 0,
        testsDetail: []
      };
    }

    const ansMap = record.answers || {};
    const histMap = record.answerHistory || {};
    const subMap = record.submitted || {};
    const manMap = record.manualCorrect || {};
    const remMap = record.remainingTimes || {};
    const metaMap = record.testMeta || {};
    const lockedTestsMap = record.lockedTests || {};
    let submittedCount = 0;
    let totalCorrectSub = 0;
    let totalAnswered = 0;
    const testsDetail = [];

    for (const b of DATA.books) {
      for (const t of b.tests) {
        const k = `${b.id}_${t.id}`;
        const ans = ansMap[k] || {};
        const hist = histMap[k] || {};
        const man = manMap[k] || {};
        const isSub = Boolean(subMap[k]);

        let answered = 0;
        let correct = 0;
        for (let q = 1; q <= 25; q++) {
          const u = ans[String(q)];
          if (u && String(u).trim() !== "") answered++;
          if (man[String(q)] || isAnswerCorrect(q, u, t.keys[String(q)])) correct++;
        }
        totalAnswered += answered;
        if (isSub) {
          submittedCount++;
          totalCorrectSub += correct;
        }
        const score5 = formatScore5(correct, 25);
        const remSec = typeof remMap[k] === "number" ? remMap[k] : null;
        const usedSec = remSec !== null ? Math.max(0, DEFAULT_TIMER_SEC - remSec) : null;
        testsDetail.push({
          bookId: b.id,
          testId: t.id,
          bookTitle: b.title,
          shortLabel: `C${b.num}·T${t.id.replace("t", "")}`,
          testTitle: t.title,
          isSub,
          isLocked: Boolean(lockedTestsMap[k]),
          answered,
          correct,
          score5,
          usedText: usedSec !== null ? formatTime(usedSec) : "—",
          meta: metaMap[k] || null,
          ans,
          man,
          hist
        });
      }
    }

    const lastSeenTs = record.lastSeen || 0;
    const isOnline = lastSeenTs > 0 && (Date.now() - lastSeenTs) < 40000;
    const presenceText = isOnline ? "Đang hoạt động" : "Không hoạt động";
    const presenceType = isOnline ? "done" : "idle";

    let activityText = "Chưa làm bài";
    let activityType = "idle";
    if (record.inProgress) {
      const bObj = DATA.books.find(b => b.id === record.bookId);
      const tObj = bObj && bObj.tests.find(t => t.id === record.testId);
      const qTxt = record.lastQuestion ? ` · Câu ${record.lastQuestion}` : "";
      activityText = `Đang làm bài ${tObj ? tObj.title : record.testId} (${bObj ? bObj.shortTitle : record.bookId})${qTxt}`;
      activityType = "active";
    } else if (submittedCount > 0) {
      activityText = `Đã hoàn thành ${submittedCount}/16 đề`;
      activityType = "done";
    } else if (totalAnswered > 0) {
      activityText = `Đang làm dở (${totalAnswered} câu)`;
      activityType = "active";
    }

    return {
      exists: true,
      submittedCount,
      totalAnswered,
      avgScore5: submittedCount > 0 ? formatScore5(totalCorrectSub / submittedCount, 25) : "0",
      presenceText,
      presenceType,
      activityText,
      activityType,
      updatedAt: record.updatedAt || 0,
      testsDetail
    };
  }

  async function adminToggleTestLock(username, detail) {
    const base = getFirebaseBaseUrl();
    const uname = sanitizeUsername(username);
    const k = `${detail.bookId}_${detail.testId}`;
    const nextLocked = !detail.isLocked;
    if (base && uname && uname !== ADMIN_USER) {
      try {
        await Promise.all([
          fetch(`${base}/ket_users/${encodeURIComponent(uname)}/lockedTests/${encodeURIComponent(k)}.json`, {
            method: nextLocked ? "PUT" : "DELETE",
            headers: { "Content-Type": "application/json" },
            body: nextLocked ? JSON.stringify(true) : undefined
          }),
          fetch(`${base}/ket_users/${encodeURIComponent(uname)}.json`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ updatedAt: Date.now() })
          })
        ]);
      } catch (e) { /* ignore */ }
    } else if (uname && uname !== ADMIN_USER) {
      try {
        const raw = localStorage.getItem(`${USER_PREFIX}${uname}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (!parsed.lockedTests) parsed.lockedTests = {};
          if (nextLocked) parsed.lockedTests[k] = true;
          else delete parsed.lockedTests[k];
          parsed.updatedAt = Date.now();
          localStorage.setItem(`${USER_PREFIX}${uname}`, JSON.stringify(parsed));
        }
      } catch (e) { /* ignore */ }
    }
    renderAdminView(true);
  }

  async function adminToggleManualGrade(username, detail, qStr, nextVal) {
    const base = getFirebaseBaseUrl();
    const uname = sanitizeUsername(username);
    const k = `${detail.bookId}_${detail.testId}`;
    if (!detail.man || typeof detail.man !== "object") detail.man = {};
    if (nextVal) {
      detail.man[qStr] = true;
    } else {
      delete detail.man[qStr];
    }

    const book = DATA.books.find(b => b.id === detail.bookId);
    const test = book && book.tests.find(t => t.id === detail.testId);
    if (test) {
      let correct = 0;
      for (let q = 1; q <= 25; q++) {
        const u = detail.ans[String(q)];
        if (detail.man[String(q)] || isAnswerCorrect(q, u, test.keys[String(q)])) correct++;
      }
      detail.correct = correct;
      detail.score5 = formatScore5(correct, 25);
    }

    if (base && uname && uname !== ADMIN_USER) {
      try {
        await Promise.all([
          fetch(`${base}/ket_users/${encodeURIComponent(uname)}/manualCorrect/${encodeURIComponent(k)}.json`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ [qStr]: nextVal ? true : null })
          }),
          fetch(`${base}/ket_users/${encodeURIComponent(uname)}.json`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ updatedAt: Date.now() })
          })
        ]);
      } catch (e) { /* ignore */ }
    }

    openAdminAnswersModal(username, detail);
    renderAdminView(true);
  }

  function openAdminAnswersModal(username, detail) {
    const book = DATA.books.find(b => b.id === detail.bookId);
    const test = book && book.tests.find(t => t.id === detail.testId);
    if (!test) return;

    document.getElementById("adminAnswersTitle").textContent =
      `Bài làm chi tiết · ${username} · ${detail.bookTitle} · ${detail.testTitle} (${detail.correct}/25 câu · ${detail.score5}/5 điểm)`;

    const rowsHtml = Array.from({ length: 25 }, (_, i) => {
      const q = i + 1;
      const qStr = String(q);
      const userVal = detail.ans[qStr] || "";
      const keyVal = test.keys[qStr] || "";
      const autoOk = isAnswerCorrect(q, userVal, keyVal);
      const isMan = Boolean(detail.man[qStr]);
      const ok = isMan || autoOk;
      const histArr = Array.isArray(detail.hist[qStr]) ? detail.hist[qStr] : [];

      const histHtml = histArr.length > 0
        ? `<div class="history-trail">${histArr.map(h => {
            const d = new Date(h.ts);
            const p = n => String(n).padStart(2, "0");
            const tStr = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
            return `<span class="history-chip">${h.val ? escapeHtml(h.val) : "∅"} <small style="opacity:0.65;">(${tStr})</small></span>`;
          }).join(" → ")}</div>`
        : `<span style="font-size:12px;color:var(--on-surface-muted);">Không có lịch sử đổi</span>`;

      let actionBtnHtml = "";
      if (!autoOk) {
        if (isMan) {
          actionBtnHtml = ` <button type="button" class="btn btn-outline btn-xs" data-admin-grade-q="${qStr}" data-next-val="0" style="margin-left:6px;padding:2px 8px;font-size:11px;">Hủy chấm</button>`;
        } else {
          actionBtnHtml = ` <button type="button" class="btn btn-primary btn-xs" data-admin-grade-q="${qStr}" data-next-val="1" style="margin-left:6px;padding:2px 8px;font-size:11px;">✓ Chấm đúng</button>`;
        }
      }

      return `
        <tr>
          <td><strong>Câu ${q}</strong></td>
          <td>${userVal ? `<strong>${escapeHtml(userVal)}</strong>` : "<span style='color:var(--on-surface-muted)'>—</span>"}</td>
          <td><strong>${escapeHtml(keyVal)}</strong></td>
          <td>
            <div style="display:flex;align-items:center;flex-wrap:wrap;gap:4px;">
              <span style="font-weight:700;color:${!userVal && !isMan ? "var(--on-surface-muted)" : (ok ? "#1e6b43" : "#B43C3C")}">
                ${!userVal && !isMan ? "Chưa làm" : (ok ? (isMan ? "✓ Đúng (chấm tay)" : "✓ Đúng") : "✗ Sai")}
              </span>
              ${actionBtnHtml}
            </div>
          </td>
          <td>${histHtml}</td>
        </tr>
      `;
    }).join("");

    const meta = detail.meta || {};
    const timeText = meta.submittedAt
      ? formatDateTime(meta.submittedAt)
      : (meta.startedAt ? formatDateTime(meta.startedAt) : "Chưa ghi nhận");
    const startText = meta.startedAt ? formatDateTime(meta.startedAt) : "—";
    const deviceText = meta.device || "Chưa ghi nhận";

    const bodyEl = document.getElementById("adminAnswersBody");
    const modalEl = document.getElementById("adminAnswersModal");
    const modalKey = `${username}:${detail.bookId}_${detail.testId}`;
    const prevScroll = (modalEl.classList.contains("open") && bodyEl.dataset.modalKey === modalKey)
      ? bodyEl.scrollTop
      : 0;
    bodyEl.dataset.modalKey = modalKey;
    bodyEl.innerHTML = `
      <div class="modal-meta-bar">
        <div><strong>Ngày &amp; giờ làm:</strong> ${escapeHtml(timeText)} ${meta.submittedAt && meta.startedAt ? `<span style="color:var(--on-surface-muted);">(Bắt đầu: ${escapeHtml(startText)})</span>` : ""}</div>
        <div><strong>Thiết bị làm:</strong> ${escapeHtml(deviceText)}</div>
      </div>
      <div class="admin-table-wrap">
        <table class="guide-table">
          <thead>
            <tr>
              <th>Câu</th>
              <th>Đáp án đã chọn</th>
              <th>Đáp án gốc</th>
              <th>Kết quả</th>
              <th>Lịch sử chỉnh sửa / thay đổi đáp án</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
    bodyEl.querySelectorAll("[data-admin-grade-q]").forEach(btn => {
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        btn.textContent = "Đang lưu...";
        await adminToggleManualGrade(username, detail, btn.dataset.adminGradeQ, btn.dataset.nextVal === "1");
      });
    });
    modalEl.classList.add("open");
    if (prevScroll > 0) bodyEl.scrollTop = prevScroll;
  }

  function stopAdminAutoRefresh() {
    if (adminPollInterval) {
      clearInterval(adminPollInterval);
      adminPollInterval = null;
    }
  }

  function startAdminAutoRefresh() {
    stopAdminAutoRefresh();
    adminPollInterval = setInterval(() => {
      if (state.mode === "admin" && state.auth.username === ADMIN_USER) {
        renderAdminView(true);
      } else {
        stopAdminAutoRefresh();
      }
    }, 4000);
  }

  async function renderAdminView(isAutoTick = false) {
    if (state.auth.username !== ADMIN_USER) return;

    const fbConfigured = Boolean(getFirebaseBaseUrl());
    const cloudAll = fbConfigured ? await pullAllUsersFromFirebase() : null;
    if (cloudAll && cloudAll._admin_config && typeof cloudAll._admin_config === "object") {
      adminConfig = {
        siteLocked: Boolean(cloudAll._admin_config.siteLocked),
        lockedUsers: cloudAll._admin_config.lockedUsers && typeof cloudAll._admin_config.lockedUsers === "object"
          ? cloudAll._admin_config.lockedUsers
          : {}
      };
      try {
        localStorage.setItem(ADMIN_CONFIG_KEY, JSON.stringify(adminConfig));
      } catch (e) { /* ignore */ }
    } else {
      loadLocalAdminConfig();
    }

    if (state.mode !== "admin" || state.auth.username !== ADMIN_USER) return;

    const studentRows = FIXED_USERS.map(uname => {
      let localRec = null;
      try {
        const raw = localStorage.getItem(`${USER_PREFIX}${uname}`);
        if (raw) localRec = JSON.parse(raw);
      } catch (e) { /* ignore */ }
      const cloudRec = cloudAll && cloudAll[uname] ? cloudAll[uname] : null;
      let rec = localRec;
      if (cloudRec && (!localRec || (cloudRec.updatedAt || 0) >= (localRec.updatedAt || 0))) {
        rec = cloudRec;
      }
      const isLocked = Boolean(adminConfig.lockedUsers && adminConfig.lockedUsers[uname]);
      return { username: uname, rec, isLocked, stats: computeRecordStats(rec) };
    });

    const activeCount = studentRows.filter(s => s.stats.exists).length;
    const onlineCount = studentRows.filter(s => s.stats.presenceText === "Đang hoạt động").length;
    const totalSubAll = studentRows.reduce((acc, s) => acc + s.stats.submittedCount, 0);
    const totalPossibleTests = FIXED_USERS.length * 16;
    const doneStudents = studentRows.filter(s => s.stats.submittedCount > 0);
    const overallAvg5 = doneStudents.length > 0
      ? (doneStudents.reduce((acc, s) => acc + Number(s.stats.avgScore5), 0) / doneStudents.length).toFixed(2).replace(/\.?0+$/, "")
      : "0";

    const selected = studentRows.find(s => s.username === adminSelectedUser) || studentRows[0];
    const now = new Date();
    const pad = n => String(n).padStart(2, "0");
    const refreshTimeStr = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

    const tableRowsHtml = studentRows.map(({ username, isLocked, stats }) => `
      <tr>
        <td>
          <strong>${escapeHtml(username)}</strong>
          ${isLocked ? `<span class="status-badge locked" style="margin-left:6px;">🔒 Đã khóa</span>` : ""}
        </td>
        <td><span class="status-badge ${stats.presenceType}">${escapeHtml(stats.presenceText)}</span></td>
        <td><span class="status-badge ${stats.activityType}">${escapeHtml(stats.activityText)}</span></td>
        <td><strong>${stats.submittedCount}/16 đề</strong> (${stats.totalAnswered} câu)</td>
        <td><strong>${stats.submittedCount > 0 ? `${stats.avgScore5}/5` : "—"}</strong></td>
        <td style="font-size:12px;color:var(--on-surface-muted);">${escapeHtml(formatDateTime(stats.updatedAt))}</td>
        <td>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn btn-outline btn-xs" data-admin-select="${escapeHtml(username)}">
              ${username === selected.username ? "Đang xem" : "Xem chi tiết"}
            </button>
            <button type="button" class="btn btn-outline btn-xs ${isLocked ? "btn-unlock-acc" : "btn-lock-acc"}" data-admin-lock="${escapeHtml(username)}">
              ${isLocked ? "🔓 Mở khóa" : "🔒 Khóa"}
            </button>
          </div>
        </td>
      </tr>
    `).join("");

    const detail16BarsHtml = selected.stats.testsDetail.map(d => {
      const pctH = d.isSub ? Math.max(10, Math.round((Number(d.score5) / 5) * 100)) : (d.answered > 0 ? 18 : 0);
      const cls = d.isSub ? "" : (d.answered > 0 ? "in-progress" : "empty");
      return `
        <div class="admin-16bar-col" title="${escapeHtml(d.bookTitle)} · ${escapeHtml(d.testTitle)}: ${d.isSub ? `${d.score5}/5` : (d.answered > 0 ? `${d.answered}/25 câu` : "Chưa làm")}">
          <span class="admin-16bar-val">${d.isSub ? d.score5 : (d.answered > 0 ? "…" : "")}</span>
          <div class="admin-16bar-track">
            <div class="admin-16bar-fill ${cls}" style="height:${pctH}%;"></div>
          </div>
          <span class="admin-16bar-lbl">${escapeHtml(d.shortLabel)}</span>
        </div>
      `;
    }).join("");

    const detailRowsHtml = selected.stats.testsDetail.map((d, idx) => `
      <tr>
        <td>${escapeHtml(d.bookTitle)}</td>
        <td><strong>${escapeHtml(d.testTitle)}</strong></td>
        <td>${d.isSub ? `<span class="status-badge done">Đã nộp</span>` : (d.answered > 0 ? `<span class="status-badge active">Đang làm (${d.answered}/25)</span>` : `<span class="status-badge idle">Chưa làm bài</span>`)}</td>
        <td>${d.isSub || d.answered > 0 ? `<strong>${d.correct}/25</strong>` : "—"}</td>
        <td>${d.isSub ? `<strong style="color:var(--emerald-dark);">${d.score5}/5</strong>` : "—"}</td>
        <td class="mono">${escapeHtml(d.usedText)}</td>
        <td>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            ${(d.isSub || d.answered > 0) ? `<button type="button" class="btn btn-outline btn-xs" data-admin-view-ans="${idx}">Xem đáp án</button>` : ""}
            ${d.isSub ? `<button type="button" class="btn ${d.isLocked ? "btn-primary" : "btn-outline"} btn-xs" data-admin-lock-test="${idx}">${d.isLocked ? "🔓 Mở khóa bài" : "🔒 Khóa bài"}</button>` : ""}
            ${!d.isSub && d.answered === 0 ? "—" : ""}
          </div>
        </td>
      </tr>
    `).join("");

    document.getElementById("mainContent").innerHTML = `
      <div class="guide-card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
          <div>
            <h2 class="section-heading" style="margin:0 0 4px;">Bảng điều khiển Quản trị · longpn</h2>
            <p style="margin:0;font-size:13px;color:var(--on-surface-muted);">
              ${fbConfigured
                ? `Tự động cập nhật liên tục từ Firebase (${FIXED_USERS.length} tài khoản) · Lần cuối: <strong>${refreshTimeStr}</strong>`
                : `Chế độ cục bộ · Lần cuối: <strong>${refreshTimeStr}</strong>`}
            </p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <button class="btn btn-sm ${adminConfig.siteLocked ? "btn-primary" : "btn-crimson"}" id="btnToggleSiteLock" type="button">
              ${adminConfig.siteLocked ? "🔓 Mở khóa trang web" : "🔒 Khóa trang web"}
            </button>
            <button class="btn btn-outline btn-sm" id="btnAdminRefresh" type="button">↻ Làm mới ngay</button>
          </div>
        </div>

        ${adminConfig.siteLocked ? `
          <div class="auth-error-box" style="margin-top:12px;">
            🔒 <strong>Trang web đang ở trạng thái KHÓA.</strong> Tất cả tài khoản học viên tạm thời không thể truy cập hoặc làm bài cho đến khi bạn bấm <strong>Mở khóa trang web</strong>.
          </div>
        ` : ""}

        <div class="admin-summary-pies">
          <div class="admin-pie-card">
            ${renderSmallDonutSvg(onlineCount / FIXED_USERS.length, `${onlineCount}/${FIXED_USERS.length}`, "Online", "#2F855A")}
            <div class="admin-pie-meta">
              <span class="admin-pie-lbl">Tổng tài khoản</span>
              <span class="admin-pie-val">${FIXED_USERS.length} tài khoản</span>
              <span class="admin-pie-sub">${onlineCount} đang hoạt động</span>
            </div>
          </div>
          <div class="admin-pie-card">
            ${renderSmallDonutSvg(activeCount / FIXED_USERS.length, `${activeCount}/${FIXED_USERS.length}`, `${Math.round((activeCount / FIXED_USERS.length) * 100)}%`, "#1B4D3E")}
            <div class="admin-pie-meta">
              <span class="admin-pie-lbl">Đã hoạt động</span>
              <span class="admin-pie-val">${activeCount} / ${FIXED_USERS.length}</span>
              <span class="admin-pie-sub">Tài khoản có bài làm</span>
            </div>
          </div>
          <div class="admin-pie-card">
            ${renderSmallDonutSvg(totalSubAll / totalPossibleTests, `${totalSubAll}`, `/${totalPossibleTests}`, "#C99B3B")}
            <div class="admin-pie-meta">
              <span class="admin-pie-lbl">Tổng đề đã nộp</span>
              <span class="admin-pie-val">${totalSubAll} đề</span>
              <span class="admin-pie-sub">Trên tổng ${totalPossibleTests} lượt</span>
            </div>
          </div>
          <div class="admin-pie-card">
            ${renderSmallDonutSvg(Number(overallAvg5) / 5, `${overallAvg5}/5`, `${Math.round((Number(overallAvg5) / 5) * 100)}%`, "#1B4D3E")}
            <div class="admin-pie-meta">
              <span class="admin-pie-lbl">Điểm TB chung</span>
              <span class="admin-pie-val">${overallAvg5} / 5</span>
              <span class="admin-pie-sub">Thang điểm 5 cao nhất</span>
            </div>
          </div>
        </div>

        <div class="admin-table-wrap">
          <table class="guide-table">
            <thead>
              <tr>
                <th>Tài khoản</th>
                <th>Trạng thái</th>
                <th>Hoạt động</th>
                <th>Tiến trình</th>
                <th>Điểm TB (thang 5)</th>
                <th>Cập nhật gần nhất</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>${tableRowsHtml}</tbody>
          </table>
        </div>

        <div class="admin-detail-panel">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
            <div>
              <strong style="font-size:15px;color:var(--primary);">Chi tiết điểm 16 đề · Tài khoản: ${escapeHtml(selected.username)}</strong>
              <div style="font-size:12.5px;color:var(--on-surface-muted);">
                ${escapeHtml(selected.stats.presenceText)} · ${escapeHtml(selected.stats.activityText)} · Điểm TB: <strong>${selected.stats.avgScore5}/5</strong>
              </div>
            </div>
            ${selected.stats.exists ? `<button class="btn btn-outline btn-xs" id="btnAdminResetUser" type="button" style="color:var(--wrong);border-color:var(--wrong);">Xóa dữ liệu tài khoản này</button>` : ""}
          </div>

          <div class="admin-16bar-chart" aria-label="Biểu đồ điểm 16 đề">${detail16BarsHtml}</div>

          <div class="admin-table-wrap" style="background:var(--surface);">
            <table class="guide-table">
              <thead>
                <tr>
                  <th>Bộ sách</th>
                  <th>Đề</th>
                  <th>Trạng thái</th>
                  <th>Số câu đúng</th>
                  <th>Điểm (thang 5)</th>
                  <th>Thời gian làm</th>
                  <th>Bài làm</th>
                </tr>
              </thead>
              <tbody>${detailRowsHtml}</tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    document.getElementById("btnAdminRefresh").addEventListener("click", () => renderAdminView(false));
    document.getElementById("btnToggleSiteLock").addEventListener("click", async () => {
      await saveAdminConfig({
        siteLocked: !adminConfig.siteLocked,
        lockedUsers: adminConfig.lockedUsers
      });
      renderAdminView(false);
    });
    document.querySelectorAll("[data-admin-select]").forEach(btn => {
      btn.addEventListener("click", () => {
        adminSelectedUser = btn.dataset.adminSelect;
        renderAdminView(false);
      });
    });
    document.querySelectorAll("[data-admin-lock]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const u = btn.dataset.adminLock;
        const nextLocked = { ...(adminConfig.lockedUsers || {}) };
        if (nextLocked[u]) delete nextLocked[u];
        else nextLocked[u] = true;
        await saveAdminConfig({
          siteLocked: adminConfig.siteLocked,
          lockedUsers: nextLocked
        });
        renderAdminView(false);
      });
    });
    document.querySelectorAll("[data-admin-view-ans]").forEach(btn => {
      btn.addEventListener("click", () => {
        const detail = selected.stats.testsDetail[Number(btn.dataset.adminViewAns)];
        if (detail) openAdminAnswersModal(selected.username, detail);
      });
    });
    document.querySelectorAll("[data-admin-lock-test]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const detail = selected.stats.testsDetail[Number(btn.dataset.adminLockTest)];
        if (!detail) return;
        btn.disabled = true;
        btn.textContent = "Đang lưu...";
        await adminToggleTestLock(selected.username, detail);
      });
    });
    const resetUserBtn = document.getElementById("btnAdminResetUser");
    if (resetUserBtn) {
      resetUserBtn.addEventListener("click", async () => {
        localStorage.removeItem(`${USER_PREFIX}${selected.username}`);
        await deleteUserFromFirebase(selected.username);
        renderAdminView(false);
      });
    }

    if (!isAutoTick) {
      startAdminAutoRefresh();
    }
  }

  function renderMainContent() {
    renderResultSummaryCard();
    if (state.mode === "admin" && state.auth.username === ADMIN_USER) {
      renderAdminView(false);
    } else {
      stopAdminAutoRefresh();
      if (state.mode === "answerkey" && isTestSubmitted()) {
        renderAnswerKeyView();
      } else if (state.mode === "stats") {
        renderStatsView();
      } else if (!isExamStarted()) {
        renderPreExamGate();
      } else {
        renderPracticeWorkspace();
      }
    }
  }

  function renderAll() {
    applyTheme();
    renderBooks();
    renderTests();
    renderModePills();
    updateTimerUI();
    updateAudioBar();
    updateChatFabVisibility();
    renderMainContent();
  }

  function initGlobalEvents() {
    document.querySelectorAll("#modePills .mode-pill").forEach(pill => {
      pill.addEventListener("click", () => {
        if (pill.dataset.mode === "answerkey" && !isTestSubmitted()) {
          alert("Bạn cần hoàn thành và nộp bài đề này trước khi xem đáp án.");
          return;
        }
        state.mode = pill.dataset.mode;
        renderModePills();
        renderMainContent();
      });
    });

    document.querySelectorAll(".nav-item[data-nav]").forEach(item => {
      item.addEventListener("click", () => {
        if (item.dataset.nav === "answerkey" && !isTestSubmitted()) {
          alert("Bạn cần hoàn thành và nộp bài đề này trước khi xem đáp án.");
          return;
        }
        state.mode = item.dataset.nav;
        renderModePills();
        renderMainContent();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });

    const toggleTheme = () => {
      state.theme = state.theme === "dark" ? "light" : "dark";
      applyTheme();
      savePersisted();
    };
    const btnRailTheme = document.getElementById("btnThemeToggleRail");
    const btnTopTheme = document.getElementById("btnThemeToggleTop");
    const btnToggleRail = document.getElementById("btnToggleRail");
    const btnRestoreRail = document.getElementById("btnRestoreRail");
    if (btnRailTheme) btnRailTheme.addEventListener("click", toggleTheme);
    if (btnTopTheme) btnTopTheme.addEventListener("click", toggleTheme);
    if (btnToggleRail) {
      btnToggleRail.addEventListener("click", () => {
        state.railCollapsed = true;
        applyTheme();
        savePersisted();
      });
    }
    if (btnRestoreRail) {
      btnRestoreRail.addEventListener("click", () => {
        state.railCollapsed = false;
        applyTheme();
        savePersisted();
      });
    }

    const btnResetTest = document.getElementById("btnResetTest");
    if (btnResetTest) btnResetTest.addEventListener("click", resetCurrentTest);

    document.getElementById("btnTimerToggle").addEventListener("click", toggleTimer);
    const btnLockTest = document.getElementById("btnLockTest");
    if (btnLockTest) btnLockTest.addEventListener("click", lockCurrentTest);
    document.getElementById("btnFinishTest").addEventListener("click", submitCurrentTest);

    // Notification Bell & Modal
    const btnNotifBell = document.getElementById("btnNotifBell");
    const notifModal = document.getElementById("notifModal");
    const closeNotifModal = () => {
      if (notifModal) notifModal.classList.remove("open");
    };
    if (btnNotifBell) {
      btnNotifBell.addEventListener("click", () => {
        if (notifModal) notifModal.classList.add("open");
        renderNotifModal();
      });
    }
    const btnCloseNotifModal = document.getElementById("btnCloseNotifModal");
    if (btnCloseNotifModal) btnCloseNotifModal.addEventListener("click", closeNotifModal);
    if (notifModal) {
      notifModal.addEventListener("click", (e) => {
        if (e.target.id === "notifModal") closeNotifModal();
      });
    }

    // Celebration Modal
    const celebrationModal = document.getElementById("celebrationModal");
    const closeCelebration = () => {
      if (celebrationModal) celebrationModal.classList.remove("open");
    };
    const btnCloseCelebration = document.getElementById("btnCloseCelebration");
    if (btnCloseCelebration) btnCloseCelebration.addEventListener("click", closeCelebration);
    if (celebrationModal) {
      celebrationModal.addEventListener("click", (e) => {
        if (e.target.id === "celebrationModal") closeCelebration();
      });
    }

    // Admin answers modal
    const adminAnswersModal = document.getElementById("adminAnswersModal");
    const closeAdminAnswers = () => adminAnswersModal.classList.remove("open");
    const btnCloseAdminAnswers = document.getElementById("btnCloseAdminAnswers");
    if (btnCloseAdminAnswers) btnCloseAdminAnswers.addEventListener("click", closeAdminAnswers);
    if (adminAnswersModal) {
      adminAnswersModal.addEventListener("click", (e) => {
        if (e.target.id === "adminAnswersModal") closeAdminAnswers();
      });
    }

    // Chat FAB & Drawer
    const chatFab = document.getElementById("chatFab");
    const btnCloseChat = document.getElementById("btnCloseChat");
    if (chatFab) {
      chatFab.addEventListener("click", () => {
        if (state.timerRunning && !isTestSubmitted()) return;
        chatOpen = !chatOpen;
        document.getElementById("chatDrawer").classList.toggle("open", chatOpen);
        if (chatOpen) {
          lastRenderedThreadSig = "";
          renderChatDrawer();
        }
      });
    }
    if (btnCloseChat) {
      btnCloseChat.addEventListener("click", () => {
        chatOpen = false;
        document.getElementById("chatDrawer").classList.remove("open");
      });
    }

    initSecurityGuards();
    window.addEventListener("pagehide", () => {
      deleteMyChatRooms(true);
    });

    // Rules modal
    const rulesModal = document.getElementById("rulesModal");
    const closeRules = () => rulesModal.classList.remove("open");
    document.getElementById("btnCloseRules").addEventListener("click", closeRules);
    document.getElementById("btnCancelRules").addEventListener("click", closeRules);
    rulesModal.addEventListener("click", (e) => {
      if (e.target.id === "rulesModal") closeRules();
    });
    document.getElementById("btnConfirmStart").addEventListener("click", () => {
      closeRules();
      beginExam();
    });

    // Custom audio controls
    const audioEl = document.getElementById("audioPlayer");

    document.getElementById("btnAudioPlay").addEventListener("click", () => {
      const submitted = isTestSubmitted();
      if (!submitted) {
        if (!state.timerRunning || state.playedAudios[currentAudioSrc]) return;
        if (audioEl.paused) {
          audioEl.play().catch(() => {});
        }
        return;
      }
      if (audioEl.paused) {
        audioEl.play().catch(() => {});
      } else {
        audioEl.pause();
      }
    });

    document.getElementById("btnSeekBack").addEventListener("click", () => {
      if (!isTestSubmitted() || isNaN(audioEl.duration)) return;
      audioEl.currentTime = Math.max(0, audioEl.currentTime - 10);
    });

    document.getElementById("btnSeekFwd").addEventListener("click", () => {
      if (!isTestSubmitted() || isNaN(audioEl.duration)) return;
      audioEl.currentTime = Math.min(audioEl.duration, audioEl.currentTime + 10);
    });

    document.getElementById("audioProgressWrap").addEventListener("click", (e) => {
      if (!isTestSubmitted() || !audioEl.duration) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      audioEl.currentTime = ratio * audioEl.duration;
    });

    audioEl.addEventListener("timeupdate", () => {
      if (!audioEl.seeking) {
        lastValidAudioTime = audioEl.currentTime;
      }
      updateAudioControlsUI();
    });

    audioEl.addEventListener("seeking", () => {
      if (!isTestSubmitted() && Math.abs(audioEl.currentTime - lastValidAudioTime) > 1.5) {
        audioEl.currentTime = lastValidAudioTime;
      }
    });

    audioEl.addEventListener("play", updateAudioControlsUI);
    audioEl.addEventListener("pause", () => {
      if (state.timerRunning && !isTestSubmitted() && !audioEl.ended && !state.playedAudios[currentAudioSrc]) {
        audioEl.play().catch(() => {});
      }
      updateAudioControlsUI();
    });
    audioEl.addEventListener("loadedmetadata", updateAudioControlsUI);

    audioEl.addEventListener("ended", () => {
      if (!isTestSubmitted()) {
        state.playedAudios[currentAudioSrc] = true;
        savePersisted();
      }
      updateAudioControlsUI();
    });

    audioEl.addEventListener("ratechange", () => {
      if (audioEl.playbackRate !== 1) audioEl.playbackRate = 1;
    });

    // Zoom modal
    document.getElementById("btnCloseZoom").addEventListener("click", () => {
      document.getElementById("zoomModal").classList.remove("open");
    });
    document.getElementById("zoomModal").addEventListener("click", (e) => {
      if (e.target.id === "zoomModal") {
        document.getElementById("zoomModal").classList.remove("open");
      }
    });

    const btnLogout = document.getElementById("btnLogout");
    if (btnLogout) {
      btnLogout.addEventListener("click", logoutUser);
    }

    const avatarInput = document.getElementById("avatarFileInput");
    if (avatarInput) {
      avatarInput.addEventListener("change", (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            const size = 160;
            const canvas = document.createElement("canvas");
            canvas.width = size;
            canvas.height = size;
            const ctx = canvas.getContext("2d");
            const minSide = Math.min(img.width, img.height);
            const sx = (img.width - minSide) / 2;
            const sy = (img.height - minSide) / 2;
            ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
            pendingAvatarUrl = canvas.toDataURL("image/jpeg", 0.78);
            const wrap = document.getElementById("authAvatarPreview");
            if (wrap) wrap.innerHTML = renderAvatarHtml(pendingAvatarUrl, "KET", 88);
          };
          img.src = reader.result;
        };
        reader.readAsDataURL(file);
        avatarInput.value = "";
      });
    }

    window.addEventListener("pagehide", () => {
      if (state.auth.username) savePersisted(true);
    });
  }

  // =========================================================================
  // SPLASH & LOGIN / REGISTER SCREEN (HÌNH 1 & HÌNH 2)
  // =========================================================================
  function textbookWavesSvg() {
    return `
      <svg class="textbook-waves-svg" viewBox="0 0 1200 900" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0,128 Q102,128 150,86 Q174,70 264,70 L1200,70 L1200,128 Z" fill="rgba(27,77,62,0.08)" />
        <path d="M0,630 Q408,765 912,720 Q1080,702 1200,675 L1200,900 L0,900 Z" fill="rgba(169,199,185,0.34)" />
        <path d="M0,702 Q528,828 1200,729 L1200,900 L0,900 Z" fill="rgba(169,199,185,0.46)" />
        <path d="M144,900 Q744,774 1200,801 L1200,900 Z" fill="rgba(27,77,62,0.16)" />
        <path d="M0,612 Q312,819 936,900" fill="none" stroke="rgba(255,255,255,0.65)" stroke-width="2" />
      </svg>
    `;
  }

  function renderAvatarHtml(avatarDataUrl, name, sizePx) {
    if (avatarDataUrl) {
      return `<div class="avatar-circle" style="width:${sizePx}px;height:${sizePx}px;"><img src="${escapeHtml(avatarDataUrl)}" alt="Avatar" /></div>`;
    }
    const initials = String(name || "K").trim().charAt(0).toUpperCase() || "K";
    return `<div class="avatar-circle" style="width:${sizePx}px;height:${sizePx}px;font-size:${Math.round(sizePx * 0.42)}px;">${escapeHtml(initials)}</div>`;
  }

  function setAppShellVisible(visible) {
    const shell = document.querySelector(".app-shell");
    const sticky = document.getElementById("stickyTimerWrap");
    const bottom = document.querySelector(".nav-bottom");
    if (shell) shell.classList.toggle("is-hidden", !visible);
    if (sticky) sticky.classList.toggle("is-hidden", !visible);
    if (bottom) bottom.classList.toggle("is-hidden", !visible);
  }

  function updateUserChip() {
    const chip = document.getElementById("userChip");
    const avatarEl = document.getElementById("userChipAvatar");
    const nameEl = document.getElementById("userChipName");
    if (!chip) return;
    if (!state.auth.username) {
      chip.style.display = "none";
      return;
    }
    chip.style.display = "inline-flex";
    const displayName = state.auth.fullName || state.auth.username;
    nameEl.textContent = displayName;
    if (state.auth.avatarDataUrl) {
      avatarEl.innerHTML = `<img src="${escapeHtml(state.auth.avatarDataUrl)}" alt="${escapeHtml(displayName)}" />`;
    } else {
      avatarEl.textContent = displayName.charAt(0).toUpperCase();
    }
  }

  function renderSplashScreen() {
    setAppShellVisible(false);
    document.getElementById("authGateRoot").innerHTML = `
      <div class="textbook-screen">
        ${textbookWavesSvg()}
        <div class="splash-content">
          <div class="splash-ministry">CAMBRIDGE ENGLISH · KEY ENGLISH TEST</div>
          <div class="splash-emblem">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="currentColor"><path d="M12 3a9 9 0 0 0-9 9v7c0 1.1.9 2 2 2h4v-8H5v-1a7 7 0 0 1 14 0v1h-4v8h4c1.1 0 2-.9 2-2v-7a9 9 0 0 0-9-9z"/></svg>
          </div>
          <div class="ribbon-tag">PAPER 2 · LISTENING</div>
          <h1 class="splash-title">Cambridge KET · CUP 1–4</h1>
          <p class="splash-sub">
            Hệ thống ôn luyện 16 đề Listening nguyên bản · Tự động lưu tiến trình làm bài theo tài khoản
          </p>
          <div class="splash-progress-track"><div class="splash-progress-fill"></div></div>
          <div style="font-weight:700;font-size:13px;color:var(--primary);">Đang mở website...</div>
        </div>
      </div>
    `;
  }

  // ---------- Security & Anti-DevTools Guards ----------
  function getSecState() {
    try {
      const raw = localStorage.getItem(SEC_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") return parsed;
      }
    } catch {}
    return { loginFailCount: 0, loginBanUntil: 0, devtoolsCount: 0, devtoolsBanUntil: 0 };
  }

  function saveSecState(sec) {
    try {
      localStorage.setItem(SEC_KEY, JSON.stringify(sec));
    } catch {}
  }

  function formatBanCountdown(ms) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function renderDevToolsBanScreen() {
    const sec = getSecState();
    const remain = (sec.devtoolsBanUntil || 0) - Date.now();
    if (remain <= 0) {
      if (banCountdownInterval) {
        clearInterval(banCountdownInterval);
        banCountdownInterval = null;
      }
      bootApp();
      return;
    }

    clearInterval(timerInterval);
    state.timerRunning = false;
    const audioEl = document.getElementById("audioPlayer");
    if (audioEl) audioEl.pause();
    setAppShellVisible(false);

    document.getElementById("authGateRoot").innerHTML = `
      <div class="textbook-screen">
        ${textbookWavesSvg()}
        <div class="onboarding-wrap">
          <div class="ribbon-tag">VI PHẠM BẢO MẬT</div>
          <div class="onboarding-card" style="text-align:center;">
            <div style="width:64px;height:64px;border-radius:50%;background:#FEF2F2;color:#B43C3C;display:flex;align-items:center;justify-content:center;">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2L1 21h22L12 2zm1 14h-2v-2h2v2zm0-4h-2V8h2v4z"/></svg>
            </div>
            <h2 class="h-display" style="font-size:22px;color:#B43C3C;margin:0;">
              Tạm khóa truy cập do mở DevTools
            </h2>
            <p style="margin:0;font-size:14px;color:var(--on-surface-muted);line-height:1.6;">
              Hệ thống phát hiện hành vi mở công cụ kiểm tra trình duyệt (DevTools) lần thứ <strong>${sec.devtoolsCount || 1}</strong>.
              Thời gian khóa tăng dần theo số lần vi phạm (5, 15, 30, 45, 60... phút).
            </p>
            <div style="font-size:28px;font-weight:800;color:#B43C3C;font-variant-numeric:tabular-nums;" id="devtoolsBanTimer">
              ${formatBanCountdown(remain)}
            </div>
            <div style="font-size:12px;color:var(--on-surface-muted);">
              Vui lòng đóng DevTools và chờ hết thời gian phạt để tiếp tục truy cập.
            </div>
          </div>
          <div class="auth-footer">Phát triển bởi <strong>longpn</strong></div>
        </div>
      </div>
    `;

    if (banCountdownInterval) clearInterval(banCountdownInterval);
    banCountdownInterval = setInterval(() => {
      const s = getSecState();
      const left = (s.devtoolsBanUntil || 0) - Date.now();
      const el = document.getElementById("devtoolsBanTimer");
      if (left <= 0) {
        clearInterval(banCountdownInterval);
        banCountdownInterval = null;
        bootApp();
      } else if (el) {
        el.textContent = formatBanCountdown(left);
      }
    }, 1000);
  }

  function triggerDevToolsBan() {
    const sec = getSecState();
    const now = Date.now();
    // Avoid double-triggering within the same active ban window unless ban expired
    if (sec.devtoolsBanUntil && sec.devtoolsBanUntil > now) {
      if (!document.getElementById("devtoolsBanTimer")) {
        renderDevToolsBanScreen();
      }
      return;
    }
    const count = (sec.devtoolsCount || 0) + 1;
    const penaltyMinutes = count <= DEVTOOLS_PENALTIES.length
      ? DEVTOOLS_PENALTIES[count - 1]
      : DEVTOOLS_PENALTIES[DEVTOOLS_PENALTIES.length - 1] + (count - DEVTOOLS_PENALTIES.length) * 15;
    sec.devtoolsCount = count;
    sec.devtoolsBanUntil = now + penaltyMinutes * 60 * 1000;
    saveSecState(sec);
    renderDevToolsBanScreen();
  }

  let securityGuardsInitialized = false;
  function initSecurityGuards() {
    if (securityGuardsInitialized) return;
    securityGuardsInitialized = true;

    document.addEventListener("contextmenu", (e) => {
      e.preventDefault();
    });

    document.addEventListener("keydown", (e) => {
      const key = (e.key || "").toLowerCase();
      const isF12 = e.key === "F12" || e.keyCode === 123;
      const isCtrlShiftDev = (e.ctrlKey || e.metaKey) && e.shiftKey && ["i", "j", "c", "k"].includes(key);
      const isCmdOptDev = e.metaKey && e.altKey && ["i", "j", "c", "u"].includes(key);
      const isViewSource = (e.ctrlKey || e.metaKey) && key === "u";
      if (isF12 || isCtrlShiftDev || isCmdOptDev || isViewSource) {
        e.preventDefault();
        e.stopPropagation();
        triggerDevToolsBan();
      }
    }, true);

    // Detect docked DevTools opened via browser menu/button on desktop
    const isTouchDevice = "ontouchstart" in window || navigator.maxTouchPoints > 0;
    if (!isTouchDevice) {
      setInterval(() => {
        const widthDiff = window.outerWidth - window.innerWidth;
        const heightDiff = window.outerHeight - window.innerHeight;
        // Normal browser chrome is smaller; docked DevTools adds >= 180px
        if (widthDiff > 190 || heightDiff > 190) {
          triggerDevToolsBan();
        }
      }, 1500);
    }
  }

  function renderAuthScreen(errorMsg = "") {
    setAppShellVisible(false);
    const sec = getSecState();
    const loginRemain = (sec.loginBanUntil || 0) - Date.now();
    const isLoginBanned = loginRemain > 0;
    const displayError = isLoginBanned
      ? `Bạn đã nhập sai mật khẩu ${sec.loginFailCount || 3} lần. Vui lòng thử lại sau ${formatBanCountdown(loginRemain)}.`
      : errorMsg;

    document.getElementById("authGateRoot").innerHTML = `
      <div class="textbook-screen">
        ${textbookWavesSvg()}
        <div class="onboarding-wrap">
          <div class="ribbon-tag">ĐĂNG NHẬP TÀI KHOẢN</div>
          <h1 class="h-display" style="font-size:28px;color:var(--title-red);text-align:center;margin:4px 0;">Cambridge KET · CUP 1–4</h1>
          <p style="margin:0;color:var(--on-surface-muted);font-size:14px;text-align:center;">
            Đăng nhập bằng tài khoản được cấp để lưu và tiếp tục tiến trình ôn luyện của bạn
          </p>

          <form class="onboarding-card" id="authForm" novalidate>
            ${displayError ? `<div class="auth-error-box" id="authErrorBox">${escapeHtml(displayError)}</div>` : ""}

            <div class="field-group">
              <label class="field-label" for="authUsername">Tên đăng nhập *</label>
              <input id="authUsername" class="input-box" type="text" autocomplete="username" placeholder="Nhập tên tài khoản được cấp" ${isLoginBanned ? "disabled" : ""} />
            </div>

            <div class="field-group">
              <label class="field-label" for="authPassword">Mật khẩu *</label>
              <input id="authPassword" class="input-box" type="password" autocomplete="current-password" placeholder="Nhập mật khẩu" ${isLoginBanned ? "disabled" : ""} />
            </div>

            <button type="submit" id="btnAuthSubmit" class="btn btn-primary" style="width:100%;height:50px;font-size:15px;" ${isLoginBanned ? "disabled" : ""}>
              ${isLoginBanned ? `Đang tạm khóa (${formatBanCountdown(loginRemain)})` : "Đăng nhập &amp; Truy cập website →"}
            </button>

            <div class="local-privacy-note">
              <span style="color:var(--primary);display:inline-flex;flex-shrink:0;margin-top:2px;">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zM9 6c0-1.66 1.34-3 3-3s3 1.34 3 3v2H9V6z"/></svg>
              </span>
              <span>Chỉ hỗ trợ các tài khoản cố định đã được cấp. Tiến trình làm bài của bạn được tự động đồng bộ giữa các thiết bị.</span>
            </div>
          </form>
          <div class="auth-footer">Phát triển bởi <strong>longpn</strong></div>
        </div>
      </div>
    `;

    if (banCountdownInterval) {
      clearInterval(banCountdownInterval);
      banCountdownInterval = null;
    }
    if (isLoginBanned) {
      banCountdownInterval = setInterval(() => {
        const s = getSecState();
        const left = (s.loginBanUntil || 0) - Date.now();
        if (left <= 0) {
          clearInterval(banCountdownInterval);
          banCountdownInterval = null;
          renderAuthScreen("");
          return;
        }
        const errEl = document.getElementById("authErrorBox");
        const btnEl = document.getElementById("btnAuthSubmit");
        if (errEl) errEl.textContent = `Bạn đã nhập sai mật khẩu ${s.loginFailCount || 3} lần. Vui lòng thử lại sau ${formatBanCountdown(left)}.`;
        if (btnEl) btnEl.textContent = `Đang tạm khóa (${formatBanCountdown(left)})`;
      }, 1000);
    }

    document.getElementById("authForm").addEventListener("submit", handleAuthSubmit);
  }

  function isUserBlockedByAdmin(username) {
    if (!username || username === ADMIN_USER) return null;
    if (adminConfig.siteLocked) return "site";
    if (adminConfig.lockedUsers && adminConfig.lockedUsers[username]) return "account";
    return null;
  }

  function renderLockedScreen(reason) {
    clearInterval(timerInterval);
    state.timerRunning = false;
    const audioEl = document.getElementById("audioPlayer");
    if (audioEl) audioEl.pause();

    setAppShellVisible(false);
    const isSite = reason === "site";
    document.getElementById("authGateRoot").innerHTML = `
      <div class="textbook-screen">
        ${textbookWavesSvg()}
        <div class="onboarding-wrap">
          <div class="ribbon-tag">${isSite ? "BẢO TRÌ / TẠM KHÓA" : "TÀI KHOẢN BỊ KHÓA"}</div>
          <div class="onboarding-card" style="text-align:center;">
            <div style="width:64px;height:64px;border-radius:50%;background:#FEF2F2;color:#B43C3C;display:flex;align-items:center;justify-content:center;">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor"><path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zM9 6c0-1.66 1.34-3 3-3s3 1.34 3 3v2H9V6z"/></svg>
            </div>
            <h2 class="h-display" style="font-size:22px;color:#B43C3C;margin:0;">
              ${isSite ? "Trang web đang tạm khóa" : "Tài khoản của bạn đang bị khóa"}
            </h2>
            <p style="margin:0;font-size:14px;color:var(--on-surface-muted);line-height:1.6;">
              ${isSite
                ? "Quản trị viên (longpn) đã tạm khóa trang web. Vui lòng quay lại sau khi trang web được mở khóa."
                : `Tài khoản <strong>${escapeHtml(state.auth.username)}</strong> hiện đã bị Quản trị viên (longpn) tạm khóa. Vui lòng liên hệ Quản trị viên (longpn) để được mở khóa.`}
            </p>
            <div style="display:flex;gap:10px;width:100%;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary" id="btnRetryLockCheck" style="flex:1;">↻ Kiểm tra lại</button>
              <button type="button" class="btn btn-outline" id="btnLockLogout" style="flex:1;">Đăng xuất</button>
            </div>
          </div>
        </div>
      </div>
    `;

    document.getElementById("btnRetryLockCheck").addEventListener("click", async () => {
      await pullAdminConfigFromFirebase();
      const blocked = isUserBlockedByAdmin(state.auth.username);
      if (!blocked) {
        enterMainApp();
      } else {
        renderLockedScreen(blocked);
      }
    });
    document.getElementById("btnLockLogout").addEventListener("click", logoutUser);
  }

  function startStudentConfigPolling() {
    if (configPollInterval) clearInterval(configPollInterval);
    configPollInterval = setInterval(async () => {
      if (!state.auth.username || state.auth.username === ADMIN_USER) return;
      const prevReason = isUserBlockedByAdmin(state.auth.username);
      await pullAdminConfigFromFirebase();
      const nextReason = isUserBlockedByAdmin(state.auth.username);
      if (nextReason && nextReason !== prevReason) {
        renderLockedScreen(nextReason);
        return;
      } else if (!nextReason && prevReason) {
        enterMainApp();
        return;
      }

      // Sync Admin manual grades & test locks if cloud record is newer
      if (getFirebaseBaseUrl() && !(state.timerRunning && !isTestSubmitted())) {
        try {
          const cloudSaved = await pullUserFromFirebase(state.auth.username);
          if (cloudSaved && (cloudSaved.updatedAt || 0) > (state.updatedAt || 0)) {
            const nextManual = cloudSaved.manualCorrect || {};
            const nextLocked = cloudSaved.lockedTests || {};
            const manualChanged = JSON.stringify(nextManual) !== JSON.stringify(state.manualCorrect || {});
            const lockChanged = JSON.stringify(nextLocked) !== JSON.stringify(state.lockedTests || {});
            if (manualChanged || lockChanged) {
              state.manualCorrect = nextManual;
              state.lockedTests = nextLocked;
              state.updatedAt = cloudSaved.updatedAt;
              localStorage.setItem(getActiveStorageKey(), JSON.stringify(buildPersistPayload()));
              renderAll();
            }
          }
        } catch (e) { /* ignore */ }
      }
    }, 5000);
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    const sec = getSecState();
    if (sec.loginBanUntil && sec.loginBanUntil > Date.now()) {
      renderAuthScreen();
      return;
    }

    const rawUser = document.getElementById("authUsername").value;
    const username = sanitizeUsername(rawUser);
    const password = document.getElementById("authPassword").value;

    if (!ALL_VALID_USERS.includes(username)) {
      renderAuthScreen("Tài khoản không hợp lệ hoặc chưa được cấp quyền truy cập.");
      return;
    }

    const expectedPassword = username === ADMIN_USER ? ADMIN_PASS : `${username}@2026`;
    if (password !== expectedPassword) {
      sec.loginFailCount = (sec.loginFailCount || 0) + 1;
      if (sec.loginFailCount >= 3) {
        const penaltyMin = (sec.loginFailCount - 2) * 5;
        sec.loginBanUntil = Date.now() + penaltyMin * 60 * 1000;
        saveSecState(sec);
        renderAuthScreen();
      } else {
        saveSecState(sec);
        const remainTries = 3 - sec.loginFailCount;
        renderAuthScreen(`Mật khẩu không chính xác. Còn ${remainTries} lần thử trước khi bị khóa 5 phút.`);
      }
      return;
    }

    if (sec.loginFailCount || sec.loginBanUntil) {
      sec.loginFailCount = 0;
      sec.loginBanUntil = 0;
      saveSecState(sec);
    }

    const submitBtn = document.getElementById("btnAuthSubmit");
    if (submitBtn && getFirebaseBaseUrl()) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Đang kiểm tra & đồng bộ...";
    }

    await pullAdminConfigFromFirebase();
    const blockedReason = isUserBlockedByAdmin(username);
    if (blockedReason) {
      renderAuthScreen(
        blockedReason === "site"
          ? "Trang web hiện đang bị Quản trị viên (longpn) tạm khóa. Vui lòng quay lại sau."
          : "Tài khoản này đang bị Quản trị viên (longpn) khóa. Vui lòng liên hệ Quản trị viên (longpn)."
      );
      return;
    }

    const localKey = `${USER_PREFIX}${username}`;
    let localSaved = null;
    try {
      const localRaw = localStorage.getItem(localKey);
      if (localRaw) localSaved = JSON.parse(localRaw);
    } catch (err) {
      // ignore parse errors
    }

    const cloudSaved = await pullUserFromFirebase(username);
    const candidates = [cloudSaved, localSaved].filter(c => c && typeof c === "object");
    candidates.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    if (candidates.length > 0) {
      applyLoadedPayload(candidates[0]);
    } else {
      state.bookId = "ket1";
      state.testId = "t1";
      state.partId = "part1";
      state.lastQuestion = null;
      state.inProgress = false;
      state.answers = {};
      state.flagged = {};
      state.manualCorrect = {};
      state.submitted = {};
      state.remainingTimes = {};
      state.playedAudios = {};
      resetTimer();
    }

    state.auth = {
      username,
      fullName: username === ADMIN_USER ? "Quản trị viên (longpn)" : username.toUpperCase(),
      avatarDataUrl: "",
      passwordHash: ""
    };

    if (username === ADMIN_USER) {
      state.mode = "admin";
    }
    state.lastSeen = Date.now();

    savePersisted(true);
    enterMainApp();
  }

  async function logoutUser() {
    clearInterval(timerInterval);
    stopAdminAutoRefresh();
    if (configPollInterval) {
      clearInterval(configPollInterval);
      configPollInterval = null;
    }
    if (presenceInterval) {
      clearInterval(presenceInterval);
      presenceInterval = null;
    }
    if (chatPollInterval) {
      clearInterval(chatPollInterval);
      chatPollInterval = null;
    }
    if (notifPollInterval) {
      clearInterval(notifPollInterval);
      notifPollInterval = null;
    }
    const bellBtn = document.getElementById("btnNotifBell");
    if (bellBtn) bellBtn.style.display = "none";
    chatOpen = false;
    chatPeer = null;
    lastRenderedThreadSig = "";
    const chatDrawer = document.getElementById("chatDrawer");
    if (chatDrawer) chatDrawer.classList.remove("open");

    await deleteMyChatRooms(false).catch(() => {});

    if (state.auth.username && state.auth.username !== ADMIN_USER) {
      state.lastSeen = 0;
      savePersisted(true);
    }

    state.timerRunning = false;
    const audioEl = document.getElementById("audioPlayer");
    if (audioEl) audioEl.pause();
    localStorage.removeItem(SESSION_KEY);
    state.auth = { username: "", fullName: "", avatarDataUrl: "", passwordHash: "" };
    updateChatFabVisibility();
    renderAuthScreen("");
  }

  // =========================================================================
  // PRESENCE HEARTBEAT & DIRECT CHAT SYSTEM
  // =========================================================================
  const chatSessionStartTs = Date.now();
  const lastReadRoomTs = {};
  let lastRenderedPeerHtml = "";

  function playNotificationSound() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      [660, 880].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.11);
        gain.gain.setValueAtTime(0.001, now + idx * 0.11);
        gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.11 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.22);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.11);
        osc.stop(now + idx * 0.11 + 0.24);
      });
      setTimeout(() => ctx.close().catch(() => {}), 700);
    } catch {}
  }

  async function deleteMyChatRooms(useKeepalive) {
    const me = state.auth.username;
    const base = getFirebaseBaseUrl();
    if (!me || !base) return;
    const peers = ALL_VALID_USERS.filter(u => u !== me);
    await Promise.all(peers.map(u => {
      const rid = chatRoomId(me, u);
      return fetch(`${base}/ket_users/_chat_v1/rooms/${encodeURIComponent(rid)}.json`, {
        method: "DELETE",
        keepalive: Boolean(useKeepalive)
      }).catch(() => {});
    }));
  }

  function computeChatAlerts(me, perms, rooms) {
    let pendingIncoming = 0;
    let unreadMsgs = 0;
    let latestAlertTs = 0;

    Object.values(perms).forEach(p => {
      if (p && p.to === me && p.status === "pending") {
        pendingIncoming++;
        if ((p.ts || 0) > latestAlertTs) latestAlertTs = p.ts || 0;
      }
    });

    ALL_VALID_USERS.filter(u => u !== me).forEach(u => {
      const rid = chatRoomId(me, u);
      const perm = perms[rid];
      const allowed = me === ADMIN_USER || u === ADMIN_USER || (perm && perm.status === "accepted");
      if (!allowed) return;
      const msgs = rooms[rid] ? Object.values(rooms[rid]) : [];
      const seenTs = lastReadRoomTs[rid] || chatSessionStartTs;
      msgs.forEach(m => {
        if (m && m.from !== me && (m.ts || 0) > seenTs) {
          unreadMsgs++;
          if ((m.ts || 0) > latestAlertTs) latestAlertTs = m.ts || 0;
        }
      });
    });

    const total = pendingIncoming + unreadMsgs;
    const sig = `${total}|${latestAlertTs}`;
    if (total > 0 && latestAlertTs > 0 && sig !== lastChatAlertSig) {
      if (lastChatAlertSig !== "") {
        playNotificationSound();
      } else if (latestAlertTs > chatSessionStartTs) {
        playNotificationSound();
      }
    }
    lastChatAlertSig = sig;
    return total;
  }

  function patchPresenceLastSeen() {
    const uname = sanitizeUsername(state.auth.username);
    const base = getFirebaseBaseUrl();
    if (!uname || uname === ADMIN_USER || !base) return;
    state.lastSeen = Date.now();
    fetch(`${base}/ket_users/${encodeURIComponent(uname)}.json`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lastSeen: state.lastSeen })
    }).catch(() => {});
  }

  function startPresenceHeartbeat() {
    if (presenceInterval) clearInterval(presenceInterval);
    if (!state.auth.username || state.auth.username === ADMIN_USER) return;
    patchPresenceLastSeen();
    presenceInterval = setInterval(() => {
      if (!state.auth.username || state.auth.username === ADMIN_USER) return;
      patchPresenceLastSeen();
    }, 15000);
  }

  function updateChatFabVisibility() {
    const fab = document.getElementById("chatFab");
    const drawer = document.getElementById("chatDrawer");
    if (!fab) return;
    const loggedIn = Boolean(state.auth.username);
    const doingExam = state.timerRunning && !isTestSubmitted();
    const shouldHide = !loggedIn || doingExam;
    fab.classList.toggle("is-hidden", shouldHide);
    if (shouldHide && drawer) {
      chatOpen = false;
      drawer.classList.remove("open");
    }
  }

  function chatRoomId(u1, u2) {
    return [sanitizeUsername(u1), sanitizeUsername(u2)].sort().join("__");
  }

  async function fetchChatData() {
    const base = getFirebaseBaseUrl();
    if (!base) return { perms: {}, rooms: {} };
    try {
      const res = await fetch(`${base}/ket_users/_chat_v1.json`, { cache: "no-store" });
      if (!res.ok) return { perms: {}, rooms: {} };
      const data = await res.json();
      if (!data || typeof data !== "object") return { perms: {}, rooms: {} };
      return {
        perms: data.perms && typeof data.perms === "object" ? data.perms : {},
        rooms: data.rooms && typeof data.rooms === "object" ? data.rooms : {}
      };
    } catch (e) {
      return { perms: {}, rooms: {} };
    }
  }

  async function setChatPermission(roomId, permObj) {
    const base = getFirebaseBaseUrl();
    if (!base) return;
    await fetch(`${base}/ket_users/_chat_v1/perms/${encodeURIComponent(roomId)}.json`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(permObj)
    });
  }

  async function sendChatMessage(roomId, text) {
    const base = getFirebaseBaseUrl();
    if (!base || !text.trim()) return;
    const msg = {
      from: state.auth.username,
      text: text.trim().slice(0, 500),
      ts: Date.now()
    };
    await fetch(`${base}/ket_users/_chat_v1/rooms/${encodeURIComponent(roomId)}.json`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(msg)
    });
  }

  function formatChatTime(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    const p = n => String(n).padStart(2, "0");
    return `${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  async function refreshChatBadgeOnly() {
    if (!state.auth.username || (state.timerRunning && !isTestSubmitted())) return;
    const me = state.auth.username;
    const { perms, rooms } = await fetchChatData();
    const totalAlerts = computeChatAlerts(me, perms, rooms);
    const badge = document.getElementById("chatFabBadge");
    if (badge) {
      badge.style.display = totalAlerts > 0 ? "inline-flex" : "none";
      badge.textContent = String(totalAlerts);
    }
  }

  function getPeerPresenceLabel(username, allUsers) {
    if (username === ADMIN_USER) return "";
    const rec = allUsers && allUsers[username];
    if (!rec || !rec.lastSeen) return `<span class="status-badge idle">Chưa hoạt động</span>`;
    if (Date.now() - rec.lastSeen <= 45000) return `<span class="status-badge online">Đang hoạt động</span>`;
    return `<span class="status-badge idle">Không hoạt động</span>`;
  }

  async function renderChatDrawer() {
    const body = document.getElementById("chatDrawerBody");
    const subEl = document.getElementById("chatDrawerSub");
    if (!body || !state.auth.username) return;
    const me = state.auth.username;
    const [{ perms, rooms }, allUsers] = await Promise.all([
      fetchChatData(),
      pullAllUsersFromFirebase().catch(() => ({}))
    ]);

    if (chatPeer) {
      const activeRid = chatRoomId(me, chatPeer);
      lastReadRoomTs[activeRid] = Date.now();
    }

    const totalAlerts = computeChatAlerts(me, perms, rooms);
    const badge = document.getElementById("chatFabBadge");
    if (badge) {
      badge.style.display = totalAlerts > 0 ? "inline-flex" : "none";
      badge.textContent = String(totalAlerts);
    }

    if (!chatPeer) {
      lastRenderedThreadSig = "";
      if (subEl) subEl.textContent = "Chọn Quản trị viên (longpn) hoặc tài khoản khác để nhắn riêng";
      const peers = ALL_VALID_USERS
        .filter(u => u !== me)
        .sort((a, b) => (a === ADMIN_USER ? -1 : b === ADMIN_USER ? 1 : 0));
      const peerListHtml = `
        <div class="chat-peer-list">
          ${peers.map(u => {
            const isAdm = u === ADMIN_USER;
            const rid = chatRoomId(me, u);
            const perm = perms[rid];
            const roomMsgs = rooms[rid] ? Object.values(rooms[rid]) : [];
            roomMsgs.sort((a, b) => (a.ts || 0) - (b.ts || 0));
            const lastMsg = roomMsgs.length > 0 ? roomMsgs[roomMsgs.length - 1] : null;

            let badgeHtml = `<span class="status-badge idle">Cần đồng ý</span>`;
            if (isAdm) {
              badgeHtml = `<span class="status-badge done">Nhắn trực tiếp</span>`;
            } else if (perm && perm.status === "accepted") {
              badgeHtml = `<span class="status-badge done">Đã kết nối</span>`;
            } else if (perm && perm.status === "pending" && perm.to === me) {
              badgeHtml = `<span class="status-badge active">Lời mời mới!</span>`;
            } else if (perm && perm.status === "pending" && perm.from === me) {
              badgeHtml = `<span class="status-badge active">Đang chờ</span>`;
            } else if (perm && perm.status === "declined") {
              badgeHtml = `<span class="status-badge locked">Đã từ chối</span>`;
            }

            const presenceHtml = getPeerPresenceLabel(u, allUsers);
            const label = isAdm ? "Quản trị viên (longpn)" : u;
            const preview = lastMsg ? `${lastMsg.from === me ? "Bạn: " : ""}${lastMsg.text}` : "Chưa có tin nhắn";
            return `
              <button type="button" class="chat-peer-btn" data-chat-peer="${escapeHtml(u)}">
                <div style="min-width:0;flex:1;">
                  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                    <span style="font-weight:700;font-size:13.5px;color:var(--primary);">${escapeHtml(label)}</span>
                    ${presenceHtml}
                  </div>
                  <div style="font-size:11.5px;color:var(--on-surface-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(preview)}</div>
                </div>
                ${badgeHtml}
              </button>
            `;
          }).join("")}
        </div>
      `;
      const prevList = body.querySelector(".chat-peer-list");
      if (prevList && peerListHtml === lastRenderedPeerHtml) {
        return;
      }
      const prevScroll = prevList ? prevList.scrollTop : 0;
      body.innerHTML = peerListHtml;
      lastRenderedPeerHtml = peerListHtml;
      const nextList = body.querySelector(".chat-peer-list");
      if (nextList && prevScroll > 0) {
        nextList.scrollTop = prevScroll;
      }
      body.querySelectorAll("[data-chat-peer]").forEach(btn => {
        btn.addEventListener("click", () => {
          chatPeer = btn.dataset.chatPeer;
          lastRenderedPeerHtml = "";
          lastRenderedThreadSig = "";
          renderChatDrawer();
        });
      });
      return;
    }
    lastRenderedPeerHtml = "";

    // Active 1-on-1 conversation
    const peerLabel = chatPeer === ADMIN_USER ? "Quản trị viên (longpn)" : chatPeer;
    if (subEl) subEl.textContent = `Đang trò chuyện với ${peerLabel}`;
    const rid = chatRoomId(me, chatPeer);
    const perm = perms[rid];
    const isAllowed = me === ADMIN_USER || chatPeer === ADMIN_USER || (perm && perm.status === "accepted");

    if (!isAllowed) {
      lastRenderedThreadSig = "";
      let gateHtml = "";
      if (perm && perm.status === "pending" && perm.to === me) {
        gateHtml = `
          <p style="margin:0 0 12px;font-size:13.5px;"><strong>${escapeHtml(chatPeer)}</strong> muốn trò chuyện riêng với bạn.</p>
          <div style="display:flex;gap:8px;justify-content:center;">
            <button type="button" class="btn btn-primary btn-sm" id="btnChatAccept">✓ Đồng ý</button>
            <button type="button" class="btn btn-outline btn-sm" id="btnChatDecline">✕ Từ chối</button>
          </div>
        `;
      } else if (perm && perm.status === "pending" && perm.from === me) {
        gateHtml = `
          <p style="margin:0;font-size:13.5px;color:var(--on-surface-muted);">
            Đã gửi lời mời trò chuyện tới <strong>${escapeHtml(chatPeer)}</strong>. Vui lòng chờ ${escapeHtml(chatPeer)} đồng ý.
          </p>
        `;
      } else {
        gateHtml = `
          <p style="margin:0 0 12px;font-size:13.5px;color:var(--on-surface-muted);">
            Để nhắn tin riêng với <strong>${escapeHtml(chatPeer)}</strong>, tài khoản này cần đồng ý lời mời của bạn.
          </p>
          <button type="button" class="btn btn-primary btn-sm" id="btnChatInvite">Gửi lời mời trò chuyện</button>
        `;
      }

      body.innerHTML = `
        <div class="chat-thread-head">
          <button type="button" class="btn btn-outline btn-xs" id="btnChatBack">← Danh sách</button>
          <strong style="font-size:13.5px;">${escapeHtml(peerLabel)}</strong>
          <span></span>
        </div>
        <div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;text-align:center;">
          ${gateHtml}
        </div>
      `;

      document.getElementById("btnChatBack").addEventListener("click", () => {
        chatPeer = null;
        lastRenderedThreadSig = "";
        renderChatDrawer();
      });
      const invBtn = document.getElementById("btnChatInvite");
      if (invBtn) {
        invBtn.addEventListener("click", async () => {
          await setChatPermission(rid, { from: me, to: chatPeer, status: "pending", ts: Date.now() });
          renderChatDrawer();
        });
      }
      const accBtn = document.getElementById("btnChatAccept");
      if (accBtn) {
        accBtn.addEventListener("click", async () => {
          await setChatPermission(rid, { from: perm.from, to: me, status: "accepted", ts: Date.now() });
          renderChatDrawer();
        });
      }
      const decBtn = document.getElementById("btnChatDecline");
      if (decBtn) {
        decBtn.addEventListener("click", async () => {
          await setChatPermission(rid, { from: perm.from, to: me, status: "declined", ts: Date.now() });
          renderChatDrawer();
        });
      }
      return;
    }

    const rawMsgs = rooms[rid] ? Object.values(rooms[rid]) : [];
    rawMsgs.sort((a, b) => (a.ts || 0) - (b.ts || 0));
    lastReadRoomTs[rid] = Date.now();
    const msgsHtml = rawMsgs.length === 0
      ? `<div style="text-align:center;color:var(--on-surface-muted);font-size:12.5px;margin-top:20px;">Hãy gửi tin nhắn đầu tiên...</div>`
      : rawMsgs.map(m => `
        <div class="chat-msg ${m.from === me ? "mine" : "theirs"}">
          <div>${escapeHtml(m.text)}</div>
          <span class="chat-msg-time">${escapeHtml(m.from === me ? "Bạn" : m.from)} · ${formatChatTime(m.ts)}</span>
        </div>
      `).join("");

    const threadSig = `${rid}|${rawMsgs.length}|${rawMsgs.length ? rawMsgs[rawMsgs.length - 1].ts : 0}`;
    const existingForm = document.getElementById("chatSendForm");
    const existingList = document.getElementById("chatMessagesList");
    if (existingForm && existingList && existingForm.dataset.activePeer === chatPeer) {
      if (threadSig !== lastRenderedThreadSig) {
        existingList.innerHTML = msgsHtml;
        existingList.scrollTop = existingList.scrollHeight;
        lastRenderedThreadSig = threadSig;
      }
      return;
    }

    body.innerHTML = `
      <div class="chat-thread-head">
        <button type="button" class="btn btn-outline btn-xs" id="btnChatBack">← Danh sách</button>
        <strong style="font-size:13.5px;">${escapeHtml(peerLabel)}</strong>
        <span class="status-badge done">Đã kết nối</span>
      </div>
      <div class="chat-messages" id="chatMessagesList">
        ${msgsHtml}
      </div>
      <form class="chat-input-row" id="chatSendForm" data-active-peer="${escapeHtml(chatPeer)}">
        <input id="chatMsgInput" type="text" placeholder="Nhập tin nhắn..." autocomplete="off" />
        <button type="submit" class="btn btn-primary btn-xs">Gửi</button>
      </form>
    `;
    lastRenderedThreadSig = threadSig;

    const msgList = document.getElementById("chatMessagesList");
    if (msgList) msgList.scrollTop = msgList.scrollHeight;

    document.getElementById("btnChatBack").addEventListener("click", () => {
      chatPeer = null;
      lastRenderedThreadSig = "";
      renderChatDrawer();
    });

    document.getElementById("chatSendForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const inp = document.getElementById("chatMsgInput");
      const val = inp ? inp.value : "";
      if (!val.trim()) return;
      inp.value = "";
      await sendChatMessage(rid, val);
      renderChatDrawer();
    });
  }

  function startChatPolling() {
    if (chatPollInterval) clearInterval(chatPollInterval);
    chatPollInterval = setInterval(() => {
      if (!state.auth.username || (state.timerRunning && !isTestSubmitted())) return;
      if (chatOpen) renderChatDrawer();
      else refreshChatBadgeOnly();
    }, 3500);
  }

  // =========================================================================
  // NOTIFICATION BELL & ADMIN RICH ANNOUNCEMENTS
  // =========================================================================
  let notifPollInterval = null;
  let announcementsCache = [];
  let lastNotifAlertSig = "";
  let pendingNotifAttachment = null;
  const NOTIF_REACTIONS = ["👍", "❤️", "😂", "😮", "👏", "🎉"];

  function sanitizeAnnouncementHtml(rawHtml) {
    const tmp = document.createElement("div");
    tmp.innerHTML = String(rawHtml || "");
    const allowedTags = new Set(["B", "STRONG", "I", "EM", "U", "S", "STRIKE", "BR", "P", "DIV", "SPAN", "FONT", "UL", "OL", "LI"]);
    function clean(node) {
      const children = Array.from(node.childNodes);
      for (const ch of children) {
        if (ch.nodeType === 3) continue;
        if (ch.nodeType !== 1) {
          ch.remove();
          continue;
        }
        if (!allowedTags.has(ch.tagName)) {
          const text = document.createTextNode(ch.textContent || "");
          ch.replaceWith(text);
          continue;
        }
        // Keep only safe color/size/font-weight/font-style/text-decoration attributes
        const colorAttr = ch.getAttribute("color");
        const styleColor = ch.style && ch.style.color ? ch.style.color : "";
        const styleBg = ch.style && ch.style.backgroundColor ? ch.style.backgroundColor : "";
        const styleSize = ch.style && ch.style.fontSize ? ch.style.fontSize : "";
        const sizeAttr = ch.tagName === "FONT" ? ch.getAttribute("size") : null;
        Array.from(ch.attributes).forEach(a => ch.removeAttribute(a.name));
        if (colorAttr) ch.style.color = colorAttr;
        if (styleColor) ch.style.color = styleColor;
        if (styleBg) ch.style.backgroundColor = styleBg;
        if (styleSize) ch.style.fontSize = styleSize;
        if (sizeAttr) ch.setAttribute("size", sizeAttr);
        clean(ch);
      }
    }
    clean(tmp);
    return tmp.innerHTML;
  }

  async function fetchAnnouncements() {
    const base = getFirebaseBaseUrl();
    if (!base) return [];
    try {
      const res = await fetch(`${base}/ket_users/_announcements_v1.json`, { cache: "no-store" });
      if (!res.ok) return [];
      const data = await res.json();
      if (!data || typeof data !== "object") return [];
      return Object.entries(data)
        .filter(([, v]) => v && typeof v === "object")
        .map(([id, v]) => ({ id, ...v }))
        .sort((a, b) => (b.ts || 0) - (a.ts || 0));
    } catch {
      return [];
    }
  }

  async function refreshAnnouncements(playSoundIfNew = false) {
    if (!state.auth.username) return;
    const me = state.auth.username;
    announcementsCache = await fetchAnnouncements();
    const unread = announcementsCache.filter(a => !(a.readBy && a.readBy[me]));
    const badge = document.getElementById("notifBellBadge");
    const bell = document.getElementById("btnNotifBell");
    if (badge) {
      badge.style.display = unread.length > 0 ? "inline-flex" : "none";
      badge.textContent = String(unread.length);
    }
    if (bell) {
      bell.classList.toggle("has-unread", unread.length > 0);
    }

    const latestUnreadTs = unread.length > 0 ? (unread[0].ts || 0) : 0;
    const sig = `${unread.length}|${latestUnreadTs}`;
    if (playSoundIfNew && unread.length > 0 && latestUnreadTs > 0 && sig !== lastNotifAlertSig) {
      if (lastNotifAlertSig !== "" || latestUnreadTs > chatSessionStartTs) {
        playNotificationSound();
      }
    }
    lastNotifAlertSig = sig;

    const modal = document.getElementById("notifModal");
    if (modal && modal.classList.contains("open")) {
      const editor = document.getElementById("notifEditor");
      const editorFocused = editor && document.activeElement === editor;
      if (!editorFocused) {
        renderNotifListOnly();
      }
    }
  }

  function renderNotifListOnly() {
    const listWrap = document.getElementById("notifListWrap");
    if (!listWrap) return;
    const me = state.auth.username;
    const isAdmin = me === ADMIN_USER;

    if (announcementsCache.length === 0) {
      listWrap.innerHTML = `<div style="text-align:center;padding:24px;color:var(--on-surface-muted);font-size:13.5px;">Chưa có thông báo nào từ Quản trị viên.</div>`;
      return;
    }

    listWrap.innerHTML = announcementsCache.map(a => {
      const isRead = Boolean(a.readBy && a.readBy[me]);
      const reactions = a.reactions && typeof a.reactions === "object" ? a.reactions : {};
      const whoList = [];
      const reactButtons = NOTIF_REACTIONS.map(emoji => {
        const usersMap = reactions[emoji] && typeof reactions[emoji] === "object" ? reactions[emoji] : {};
        const users = Object.keys(usersMap).filter(u => usersMap[u]);
        const active = Boolean(usersMap[me]);
        if (users.length > 0) {
          whoList.push(`${emoji} ${users.join(", ")}`);
        }
        return `<button type="button" class="notif-react-btn ${active ? "active" : ""}" data-notif-react="${escapeHtml(a.id)}" data-emoji="${escapeHtml(emoji)}">${emoji} <span>${users.length || ""}</span></button>`;
      }).join("");

      let attachHtml = "";
      if (a.attachment && a.attachment.dataUrl) {
        const att = a.attachment;
        if (String(att.type || "").startsWith("image/")) {
          attachHtml = `
            <div class="notif-attachment-box">
              <img src="${att.dataUrl}" alt="${escapeHtml(att.name || "Ảnh đính kèm")}" />
              <a href="${att.dataUrl}" download="${escapeHtml(att.name || "image")}" class="btn btn-outline btn-xs">⬇ Tải ảnh (${escapeHtml(att.name || "image")})</a>
            </div>
          `;
        } else {
          attachHtml = `
            <div class="notif-attachment-box" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
              <span>📎 <strong>${escapeHtml(att.name || "Tệp đính kèm")}</strong></span>
              <div style="display:flex;gap:6px;">
                <a href="${att.dataUrl}" target="_blank" rel="noopener" class="btn btn-outline btn-xs">Xem tệp</a>
                <a href="${att.dataUrl}" download="${escapeHtml(att.name || "file")}" class="btn btn-primary btn-xs">⬇ Tải xuống</a>
              </div>
            </div>
          `;
        }
      }

      return `
        <article class="notif-item ${isRead ? "" : "unread"}">
          <div class="notif-item-head">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span class="status-badge ${isRead ? "idle" : "done"}">${isRead ? "Đã đọc" : "Mới · Chưa đọc"}</span>
              <strong style="font-size:13px;color:var(--primary);">Quản trị viên (${escapeHtml(a.author || "longpn")})</strong>
              <span style="font-size:11.5px;color:var(--on-surface-muted);">${escapeHtml(formatDateTime(a.ts))}</span>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-outline btn-xs" data-notif-read="${escapeHtml(a.id)}">
                ${isRead ? "Đánh dấu chưa đọc" : "✓ Đánh dấu đã đọc"}
              </button>
              ${isAdmin ? `<button type="button" class="btn btn-outline btn-xs" data-notif-del="${escapeHtml(a.id)}" style="color:#B43C3C;border-color:#B43C3C;">Xóa</button>` : ""}
            </div>
          </div>
          <div class="notif-item-content">${sanitizeAnnouncementHtml(a.html)}</div>
          ${attachHtml}
          <div class="notif-reactions">
            ${reactButtons}
            ${whoList.length > 0 ? `<div class="notif-react-who">Người đã thả cảm xúc: <strong>${escapeHtml(whoList.join(" · "))}</strong></div>` : ""}
          </div>
        </article>
      `;
    }).join("");

    listWrap.querySelectorAll("[data-notif-read]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.notifRead;
        const ann = announcementsCache.find(x => x.id === id);
        if (!ann) return;
        const nextRead = !(ann.readBy && ann.readBy[me]);
        const base = getFirebaseBaseUrl();
        if (base) {
          await fetch(`${base}/ket_users/_announcements_v1/${encodeURIComponent(id)}/readBy/${encodeURIComponent(me)}.json`, {
            method: nextRead ? "PUT" : "DELETE",
            headers: { "Content-Type": "application/json" },
            body: nextRead ? JSON.stringify(true) : undefined
          }).catch(() => {});
        }
        await refreshAnnouncements(false);
        renderNotifListOnly();
      });
    });

    listWrap.querySelectorAll("[data-notif-react]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.notifReact;
        const emoji = btn.dataset.emoji;
        const ann = announcementsCache.find(x => x.id === id);
        if (!ann) return;
        const cur = Boolean(ann.reactions && ann.reactions[emoji] && ann.reactions[emoji][me]);
        const base = getFirebaseBaseUrl();
        if (base) {
          await fetch(`${base}/ket_users/_announcements_v1/${encodeURIComponent(id)}/reactions/${encodeURIComponent(emoji)}/${encodeURIComponent(me)}.json`, {
            method: cur ? "DELETE" : "PUT",
            headers: { "Content-Type": "application/json" },
            body: cur ? undefined : JSON.stringify(true)
          }).catch(() => {});
        }
        await refreshAnnouncements(false);
        renderNotifListOnly();
      });
    });

    listWrap.querySelectorAll("[data-notif-del]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.notifDel;
        const base = getFirebaseBaseUrl();
        if (base) {
          await fetch(`${base}/ket_users/_announcements_v1/${encodeURIComponent(id)}.json`, {
            method: "DELETE"
          }).catch(() => {});
        }
        await refreshAnnouncements(false);
        renderNotifListOnly();
      });
    });
  }

  async function renderNotifModal() {
    const body = document.getElementById("notifModalBody");
    if (!body) return;
    const isAdmin = state.auth.username === ADMIN_USER;
    pendingNotifAttachment = null;

    const composerHtml = isAdmin ? `
      <div class="notif-composer">
        <div style="font-weight:700;font-size:13.5px;color:var(--primary);margin-bottom:8px;">Soạn thông báo mới gửi tất cả tài khoản</div>
        <div class="notif-toolbar">
          <button type="button" class="notif-tool-btn" data-cmd="bold" title="In đậm"><b>B</b></button>
          <button type="button" class="notif-tool-btn" data-cmd="italic" title="In nghiêng"><i>I</i></button>
          <button type="button" class="notif-tool-btn" data-cmd="underline" title="Gạch chân"><u>U</u></button>
          <button type="button" class="notif-tool-btn" data-cmd="strikeThrough" title="Gạch ngang"><s>S</s></button>
          <select id="notifFontSize" class="notif-tool-btn" title="Cỡ chữ">
            <option value="3">Cỡ bình thường</option>
            <option value="4">Cỡ vừa</option>
            <option value="5">Cỡ lớn</option>
          </select>
          <input type="color" id="notifForeColor" class="notif-color-input" value="#1B4D3E" title="Màu chữ" />
          <button type="button" class="notif-tool-btn" data-cmd="removeFormat" title="Xóa định dạng">Bỏ định dạng</button>
        </div>
        <div id="notifEditor" class="notif-editor" contenteditable="true" data-placeholder="Nhập nội dung thông báo (có thể bôi đen để in đậm, nghiêng, đổi màu chữ)..."></div>
        <div class="notif-composer-foot">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <label class="btn btn-outline btn-xs" style="cursor:pointer;">
              📎 Đính kèm ảnh / PDF / tệp
              <input type="file" id="notifFileInput" accept="image/*,.pdf,.doc,.docx,.txt,.xlsx,.zip" hidden />
            </label>
            <span id="notifAttachName" style="font-size:12px;color:var(--on-surface-muted);"></span>
          </div>
          <button type="button" class="btn btn-primary btn-sm" id="btnSendNotif">📢 Gửi thông báo</button>
        </div>
      </div>
    ` : "";

    body.innerHTML = `${composerHtml}<div id="notifListWrap" class="notif-list">Đang tải thông báo...</div>`;

    if (isAdmin) {
      const editor = document.getElementById("notifEditor");
      body.querySelectorAll("[data-cmd]").forEach(btn => {
        btn.addEventListener("click", () => {
          editor.focus();
          document.execCommand(btn.dataset.cmd, false, null);
        });
      });
      const colorInp = document.getElementById("notifForeColor");
      if (colorInp) {
        colorInp.addEventListener("input", () => {
          editor.focus();
          document.execCommand("foreColor", false, colorInp.value);
        });
      }
      const sizeSel = document.getElementById("notifFontSize");
      if (sizeSel) {
        sizeSel.addEventListener("change", () => {
          editor.focus();
          document.execCommand("fontSize", false, sizeSel.value);
        });
      }
      const fileInp = document.getElementById("notifFileInput");
      const attachLbl = document.getElementById("notifAttachName");
      if (fileInp) {
        fileInp.addEventListener("change", () => {
          const f = fileInp.files && fileInp.files[0];
          if (!f) return;
          if (f.size > 2.5 * 1024 * 1024) {
            attachLbl.textContent = "Tệp vượt quá 2.5MB, vui lòng chọn tệp nhỏ hơn.";
            fileInp.value = "";
            pendingNotifAttachment = null;
            return;
          }
          const reader = new FileReader();
          reader.onload = () => {
            pendingNotifAttachment = {
              name: f.name,
              type: f.type || "application/octet-stream",
              size: f.size,
              dataUrl: String(reader.result || "")
            };
            attachLbl.innerHTML = `Đã chọn: <strong>${escapeHtml(f.name)}</strong>`;
          };
          reader.readAsDataURL(f);
        });
      }
      const sendBtn = document.getElementById("btnSendNotif");
      if (sendBtn) {
        sendBtn.addEventListener("click", async () => {
          const cleanHtml = sanitizeAnnouncementHtml(editor.innerHTML).trim();
          if (!cleanHtml && !pendingNotifAttachment) return;
          sendBtn.disabled = true;
          sendBtn.textContent = "Đang gửi...";
          const base = getFirebaseBaseUrl();
          const payload = {
            html: cleanHtml || "<em>(Tệp đính kèm)</em>",
            attachment: pendingNotifAttachment,
            ts: Date.now(),
            author: ADMIN_USER,
            readBy: { [ADMIN_USER]: true },
            reactions: {}
          };
          if (base) {
            await fetch(`${base}/ket_users/_announcements_v1.json`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload)
            }).catch(() => {});
          }
          editor.innerHTML = "";
          pendingNotifAttachment = null;
          if (attachLbl) attachLbl.textContent = "";
          if (fileInp) fileInp.value = "";
          sendBtn.disabled = false;
          sendBtn.textContent = "📢 Gửi thông báo";
          await refreshAnnouncements(false);
          renderNotifListOnly();
        });
      }
    }

    await refreshAnnouncements(false);
    renderNotifListOnly();
  }

  function startNotifPolling() {
    if (notifPollInterval) clearInterval(notifPollInterval);
    refreshAnnouncements(false);
    notifPollInterval = setInterval(() => {
      if (!state.auth.username) return;
      refreshAnnouncements(true);
    }, 5000);
  }

  function enterMainApp() {
    const blocked = isUserBlockedByAdmin(state.auth.username);
    if (blocked) {
      renderLockedScreen(blocked);
      startStudentConfigPolling();
      return;
    }
    document.getElementById("authGateRoot").innerHTML = "";
    setAppShellVisible(true);
    updateUserChip();
    const bellBtn = document.getElementById("btnNotifBell");
    if (bellBtn) bellBtn.style.display = "inline-flex";
    renderAll();
    if (state.auth.username !== ADMIN_USER) {
      startStudentConfigPolling();
      startPresenceHeartbeat();
    }
    startChatPolling();
    refreshChatBadgeOnly();
    startNotifPolling();
    if (state.lastQuestion && isExamStarted() && !isTestSubmitted()) {
      setTimeout(() => {
        const el = document.getElementById(`question-${state.lastQuestion}`);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 180);
    }
  }

  async function bootApp() {
    loadPersisted();
    applyTheme();
    initGlobalEvents();

    const sec = getSecState();
    if (sec.devtoolsBanUntil && sec.devtoolsBanUntil > Date.now()) {
      renderDevToolsBanScreen();
      return;
    }

    renderSplashScreen();

    const delay = new Promise(resolve => setTimeout(resolve, 1100));
    const cfgPromise = pullAdminConfigFromFirebase().catch(() => {});
    let fbPromise = Promise.resolve();
    if (state.auth.username && state.auth.username !== ADMIN_USER && getFirebaseBaseUrl()) {
      fbPromise = pullUserFromFirebase(state.auth.username)
        .then(cloudSaved => {
          if (cloudSaved && (cloudSaved.updatedAt || 0) > (state.updatedAt || 0)) {
            applyLoadedPayload(cloudSaved);
            localStorage.setItem(getActiveStorageKey(), JSON.stringify(buildPersistPayload()));
          }
        })
        .catch(() => {});
    }

    await Promise.all([delay, cfgPromise, fbPromise]);

    if (state.auth.username && ALL_VALID_USERS.includes(state.auth.username)) {
      if (state.auth.username === ADMIN_USER) state.mode = "admin";
      enterMainApp();
    } else {
      renderAuthScreen("");
    }
  }

  bootApp();
})();
