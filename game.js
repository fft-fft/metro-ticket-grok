/* 儿童地铁售票机：听「去××站」，在线路图上点出这一站。 */
(function () {
  "use strict";

  // 按钮在样式里是 128×68。改按钮尺寸时要一起改这里的间距，避免站名叠在一起。
  const STAGE = { w: 620, h: 370 };
  const STATIONS = [
    { name: "太阳", lines: ["red"], x: 84, y: 222 },
    { name: "月亮", lines: ["red"], x: 234, y: 222 },
    { name: "星星", lines: ["red", "blue"], x: 384, y: 222 },
    { name: "彩虹", lines: ["red"], x: 534, y: 222 },
    { name: "苹果", lines: ["blue"], x: 384, y: 50 },
    { name: "香蕉", lines: ["blue"], x: 384, y: 136 },
    { name: "火车", lines: ["blue"], x: 384, y: 308 },
  ];

  const machine = document.getElementById("machine");
  const stage = document.getElementById("map-stage");
  const rails = document.getElementById("rails");
  const layer = document.getElementById("station-layer");
  const targetName = document.getElementById("target-name");
  const hint = document.getElementById("hint");
  const replay = document.getElementById("replay");
  const count = document.getElementById("count");
  const trayHint = document.getElementById("tray-hint");
  const ticketSlot = document.getElementById("ticket-slot");
  const mapFit = document.getElementById("map-fit");

  let target = "";
  let tickets = 0;
  let misses = 0;
  let locked = false;
  let unlocked = false;
  let rewardTimer = 0;
  let awayTimer = 0;
  let audioCtx = null;

  function phrase(name) {
    return "去" + name + "站";
  }

  function pick(previous) {
    const names = STATIONS.map(function (station) { return station.name; });
    let name = names[Math.floor(Math.random() * names.length)];
    let guard = 0;
    while (previous && name === previous && guard < 8) {
      name = names[Math.floor(Math.random() * names.length)];
      guard += 1;
    }
    return name;
  }

  function stationByName(name) {
    return STATIONS.find(function (station) { return station.name === name; });
  }

  function lineKind(name) {
    const station = stationByName(name);
    if (!station || station.lines.length > 1) return "both";
    return station.lines[0];
  }

  function lineLabel(kind) {
    if (kind === "both") return "红线 · 蓝线";
    if (kind === "red") return "红线";
    return "蓝线";
  }

  function fitMap() {
    const width = mapFit.clientWidth;
    const height = mapFit.clientHeight;
    if (!width || !height) return;
    const scale = Math.min(width / STAGE.w, height / STAGE.h);
    stage.style.setProperty("--scale", String(Math.max(0.42, Math.min(scale, 1.85))));
  }

  function drawMap() {
    const horizontal = STATIONS.filter(function (station) {
      return station.lines.indexOf("red") !== -1;
    }).sort(function (a, b) { return a.x - b.x; });
    const vertical = STATIONS.filter(function (station) {
      return station.lines.indexOf("blue") !== -1;
    }).sort(function (a, b) { return a.y - b.y; });
    const y = horizontal[0].y;
    const x = vertical[0].x;
    const x1 = horizontal[0].x - 72;
    const x2 = horizontal[horizontal.length - 1].x + 72;
    const y1 = vertical[0].y - 40;
    const y2 = vertical[vertical.length - 1].y + 52;

    rails.setAttribute("viewBox", "0 0 " + STAGE.w + " " + STAGE.h);
    rails.setAttribute("preserveAspectRatio", "none");
    rails.replaceChildren();

    function addLine(cls, xStart, yStart, xEnd, yEnd) {
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("class", cls);
      line.setAttribute("x1", String(xStart));
      line.setAttribute("y1", String(yStart));
      line.setAttribute("x2", String(xEnd));
      line.setAttribute("y2", String(yEnd));
      rails.appendChild(line);
    }

    addLine("rail-casing", x1, y, x2, y);
    addLine("rail-casing", x, y1, x, y2);
    addLine("rail-red", x1, y, x2, y);
    addLine("rail-blue", x, y1, x, y2);

    layer.replaceChildren();
    STATIONS.forEach(function (station) {
      const button = document.createElement("button");
      button.type = "button";
      const kind = station.lines.length > 1 ? "both" : station.lines[0];
      button.className = "station station-" + kind;
      button.dataset.name = station.name;
      button.style.setProperty("--x", (station.x / STAGE.w) * 100 + "%");
      button.style.setProperty("--y", (station.y / STAGE.h) * 100 + "%");
      button.textContent = station.name;
      button.setAttribute("aria-label", phrase(station.name));
      button.addEventListener("click", function () {
        onStation(station.name);
      });
      layer.appendChild(button);
    });
  }

  function clearHint() {
    hint.replaceChildren();
  }

  function showHint() {
    hint.replaceChildren();
    hint.append("再找一次，去");
    const strong = document.createElement("strong");
    strong.textContent = target;
    hint.append(strong);
    hint.append("站");
  }

  function clearStationStyles() {
    layer.querySelectorAll(".station").forEach(function (button) {
      button.classList.remove("is-shaking", "is-right");
      button.removeAttribute("aria-disabled");
    });
  }

  function setLocked(next) {
    locked = next;
    machine.classList.toggle("is-locked", next);
    layer.querySelectorAll(".station").forEach(function (button) {
      if (next) button.setAttribute("aria-disabled", "true");
      else button.removeAttribute("aria-disabled");
    });
  }

  function clearTicket() {
    ticketSlot.replaceChildren();
    trayHint.hidden = false;
  }

  function buildTicket(name) {
    const kind = lineKind(name);
    const ticket = document.createElement("article");
    ticket.className = "ticket ticket-" + kind;
    ticket.setAttribute("aria-label", phrase(name) + "的票");

    const stripe = document.createElement("div");
    stripe.className = "ticket-stripe";

    const main = document.createElement("div");
    main.className = "ticket-main";

    const label = document.createElement("p");
    label.className = "ticket-label";
    label.textContent = "地铁票";

    const dest = document.createElement("p");
    dest.className = "ticket-dest";
    const go = document.createElement("span");
    go.textContent = "去";
    const strong = document.createElement("strong");
    strong.textContent = name;
    const stop = document.createElement("span");
    stop.textContent = "站";
    dest.append(go, strong, stop);

    const line = document.createElement("p");
    line.className = "ticket-line";
    line.textContent = lineLabel(kind);

    main.append(label, dest, line);
    ticket.append(stripe, main);
    return ticket;
  }

  function showTicket(name) {
    const ticket = buildTicket(name);
    ticketSlot.replaceChildren(ticket);
    trayHint.hidden = true;
    ticket.classList.remove("is-out");
    void ticket.offsetWidth;
    ticket.classList.add("is-out");
  }

  function pickVoice() {
    if (!window.speechSynthesis) return null;
    const voices = window.speechSynthesis.getVoices();
    return (
      voices.find(function (voice) {
        return /^zh[-_]CN$/i.test(voice.lang || "") && /婷婷|ting|meijia|美佳|sinji/i.test(voice.name || "");
      }) ||
      voices.find(function (voice) { return /^zh[-_]CN$/i.test(voice.lang || ""); }) ||
      voices.find(function (voice) { return /^zh/i.test(voice.lang || ""); }) ||
      null
    );
  }

  function speak(text) {
    if (!window.speechSynthesis) return;
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "zh-CN";
    utter.rate = 0.86;
    utter.pitch = 1.02;
    const voice = pickVoice();
    if (voice) utter.voice = voice;
    utter.onstart = function () { replay.classList.add("is-speaking"); };
    utter.onend = function () { replay.classList.remove("is-speaking"); };
    utter.onerror = function () { replay.classList.remove("is-speaking"); };
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utter);
  }

  function unlockAudio() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    if (!audioCtx) audioCtx = new AudioContext();
    if (audioCtx.state === "suspended") audioCtx.resume();
  }

  function chime() {
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    [523.25, 659.25].forEach(function (freq, index) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = now + index * 0.09;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.06, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.38);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + 0.4);
    });
  }

  function markHeard() {
    unlocked = true;
    replay.textContent = "再听一次";
    replay.classList.remove("is-invite");
  }

  function ask() {
    window.clearTimeout(rewardTimer);
    window.clearTimeout(awayTimer);
    setLocked(false);
    clearStationStyles();
    clearHint();
    clearTicket();
    misses = 0;
    replay.classList.remove("is-invite");
    if (unlocked) replay.textContent = "再听一次";
    target = pick(target);
    targetName.textContent = target;
    if (unlocked) speak(phrase(target));
  }

  function succeed(name) {
    setLocked(true);
    clearHint();
    const button = layer.querySelector('[data-name="' + name + '"]');
    if (button) button.classList.add("is-right");
    tickets += 1;
    count.textContent = "已经拿到 " + tickets + " 张票";
    showTicket(name);
    chime();
    rewardTimer = window.setTimeout(function () {
      const ticket = ticketSlot.querySelector(".ticket");
      if (!ticket) {
        ask();
        return;
      }
      ticket.classList.add("is-away");
      awayTimer = window.setTimeout(ask, 280);
    }, 3000);
  }

  function shake(name) {
    const button = layer.querySelector('[data-name="' + name + '"]');
    if (!button) return;
    button.classList.remove("is-shaking");
    void button.offsetWidth;
    button.classList.add("is-shaking");
  }

  function onStation(name) {
    if (locked || !target) return;
    unlockAudio();
    const first = !unlocked;
    markHeard();
    if (name === target) {
      succeed(name);
      return;
    }
    misses += 1;
    showHint();
    shake(name);
    if (first || misses === 2) speak(phrase(target));
    if (misses >= 2) replay.classList.add("is-invite");
  }

  replay.addEventListener("click", function () {
    unlockAudio();
    markHeard();
    if (target) speak(phrase(target));
  });

  if (window.speechSynthesis) {
    window.speechSynthesis.getVoices();
    window.speechSynthesis.addEventListener("voiceschanged", function () {
      window.speechSynthesis.getVoices();
    });
  }

  drawMap();
  ask();
  fitMap();
  window.addEventListener("resize", fitMap);
  if (window.ResizeObserver) {
    const observer = new ResizeObserver(fitMap);
    observer.observe(mapFit);
  }
})();
