/* 上海地铁售票机：听「去××站」，在线路图上点出这一站。 */
(function () {
  "use strict";

  var NET = window.SH_METRO;
  if (!NET) return;

  var PAD = 84;
  var machine = document.getElementById("machine");
  var world = document.getElementById("world");
  var rails = document.getElementById("rails");
  var dots = document.getElementById("dot-layer");
  var layer = document.getElementById("station-layer");
  var viewport = document.getElementById("viewport");
  var targetName = document.getElementById("target-name");
  var targetTail = document.getElementById("target-tail");
  var hint = document.getElementById("hint");
  var replay = document.getElementById("replay");
  var count = document.getElementById("count");
  var trayHint = document.getElementById("tray-hint");
  var ticketSlot = document.getElementById("ticket-slot");
  var legend = document.getElementById("legend");
  var back = document.getElementById("back");
  var zoomIn = document.getElementById("zoom-in");
  var zoomOut = document.getElementById("zoom-out");
  var zoomFit = document.getElementById("zoom-fit");

  var stations = NET.stations;
  var quiz = NET.quiz;
  var quizSet = {};
  quiz.forEach(function (name) { quizSet[name] = true; });

  var lineMap = {};
  NET.lines.forEach(function (line) { lineMap[line.id] = line; });

  var byName = {};
  stations.forEach(function (station) {
    if (!byName[station.name]) byName[station.name] = [];
    byName[station.name].push(station);
  });

  var params = new URLSearchParams(location.search);
  var testing = params.get("test") === "1";
  var requested = params.get("station");

  var target = "";
  var company = [];
  var tickets = 0;
  var misses = 0;
  var locked = false;
  var unlocked = false;
  var mode = "play";
  var zoom = 1;
  var tx = 0;
  var ty = 0;
  var questionView = null;
  var rewardTimer = 0;
  var awayTimer = 0;
  var labelTimer = 0;
  var audioCtx = null;
  var dragged = false;
  var pan = null;
  var pinch = null;
  var pointers = new Map();

  world.style.width = NET.width + "px";
  world.style.height = NET.height + "px";

  function phrase(name) {
    if (name.charAt(name.length - 1) === "站") return "去" + name;
    return "去" + name + "站";
  }

  function primary(name) {
    return byName[name] ? byName[name][0] : null;
  }

  function metrics() {
    var narrow = window.innerWidth < 700;
    return narrow
      ? { font: 26, extra: 34, height: 54 }
      : { font: 32, extra: 42, height: 64 };
  }

  function labelWidth(name) {
    var m = metrics();
    return name.length * m.font + m.extra;
  }

  function pairZoom(a, b) {
    var dx = Math.abs(a.x - b.x);
    var dy = Math.abs(a.y - b.y);
    var needX = (labelWidth(a.name) + labelWidth(b.name)) / 2 + 16;
    var needY = metrics().height + 16;
    var zx = dx > 0.4 ? needX / dx : Infinity;
    var zy = dy > 0.4 ? needY / dy : Infinity;
    return Math.min(zx, zy);
  }

  function boundsOf(list, extra) {
    var minX = Infinity;
    var minY = Infinity;
    var maxX = -Infinity;
    var maxY = -Infinity;
    list.forEach(function (station) {
      minX = Math.min(minX, station.x);
      minY = Math.min(minY, station.y);
      maxX = Math.max(maxX, station.x);
      maxY = Math.max(maxY, station.y);
    });
    return {
      minX: minX - extra,
      minY: minY - extra,
      maxX: maxX + extra,
      maxY: maxY + extra,
    };
  }

  function viewSize() {
    return {
      w: Math.max(1, viewport.clientWidth),
      h: Math.max(1, viewport.clientHeight),
    };
  }

  function fitZoom(box) {
    var view = viewSize();
    var bw = Math.max(40, box.maxX - box.minX);
    var bh = Math.max(40, box.maxY - box.minY);
    var marginX = view.w < 700 ? 78 : 100;
    var marginY = view.w < 700 ? 34 : 42;
    return Math.min(
      Math.max(80, view.w - marginX * 2) / bw,
      Math.max(80, view.h - marginY * 2) / bh
    );
  }

  function nearestGap(station) {
    var best = Infinity;
    stations.forEach(function (other) {
      if (other.id === station.id) return;
      var dist = Math.hypot(other.x - station.x, other.y - station.y);
      if (dist > 0.4) best = Math.min(best, dist);
    });
    return best === Infinity ? 80 : best;
  }

  function maxZoomFor(station) {
    var view = viewSize();
    var shortSide = Math.max(180, Math.min(view.w, view.h));
    return shortSide / Math.max(28, nearestGap(station) * 3.6);
  }

  function worldFit() {
    var view = viewSize();
    return Math.min(view.w / NET.width, view.h / NET.height) * 0.96;
  }

  function clampZoom(next) {
    var minZ = worldFit() * 0.98;
    var cap = primary(target) ? maxZoomFor(primary(target)) * 1.8 : minZ * 4;
    if (!isFinite(cap) || cap < minZ) cap = minZ * 4;
    return Math.max(minZ, Math.min(cap, next));
  }

  function setView(nextZoom, nextTx, nextTy) {
    zoom = nextZoom;
    tx = nextTx;
    ty = nextTy;
    world.style.transform = "translate(" + tx + "px," + ty + "px) scale(" + zoom + ")";
    world.style.setProperty("--z", String(zoom));
  }

  function clampPan() {
    var view = viewSize();
    var w = NET.width * zoom;
    var h = NET.height * zoom;
    var margin = 48;
    if (w <= view.w) tx = (view.w - w) / 2;
    else tx = Math.min(margin, Math.max(view.w - w - margin, tx));
    if (h <= view.h) ty = (view.h - h) / 2;
    else ty = Math.min(margin, Math.max(view.h - h - margin, ty));
    setView(zoom, tx, ty);
  }

  function applyFrame(box, nextZoom) {
    var view = viewSize();
    var cx = (box.minX + box.maxX) / 2;
    var cy = (box.minY + box.maxY) / 2;
    zoom = nextZoom;
    tx = view.w / 2 - cx * zoom;
    ty = view.h / 2 - cy * zoom;
    clampPan();
  }

  function placement(list) {
    var box = boundsOf(list, list.length < 2 ? 240 : PAD);
    var next = Math.min(fitZoom(box), maxZoomFor(list[0]));
    if (!isFinite(next) || next <= 0) next = worldFit();
    return { box: box, zoom: next };
  }

  function fits(list) {
    var place = placement(list);
    var i;
    var j;
    for (i = 0; i < list.length; i += 1) {
      for (j = i + 1; j < list.length; j += 1) {
        if (pairZoom(list[i], list[j]) > place.zoom * 1.04) return false;
      }
    }
    return true;
  }

  function chooseCompany(station) {
    var pool = stations.filter(function (other) {
      return other.name !== station.name && other.name.length <= 5 && other.name.indexOf("·") === -1 && !/\d/.test(other.name);
    });
    pool.sort(function (a, b) {
      return Math.hypot(a.x - station.x, a.y - station.y) - Math.hypot(b.x - station.x, b.y - station.y);
    });
    var visible = [station];
    var seen = {};
    seen[station.name] = true;
    function gather(limit) {
      pool.forEach(function (other) {
        if (visible.length >= 5 || seen[other.name]) return;
        if (Math.hypot(other.x - station.x, other.y - station.y) > limit) return;
        var trial = visible.concat([other]);
        if (!fits(trial)) return;
        visible.push(other);
        seen[other.name] = true;
      });
    }
    gather(240);
    if (visible.length < 3) gather(420);
    return visible;
  }

  function frameCompany() {
    mode = "play";
    var place = placement(company);
    applyFrame(place.box, place.zoom);
    questionView = { tx: tx, ty: ty, zoom: zoom };
  }

  function frameWorld() {
    mode = "all";
    var view = viewSize();
    zoom = worldFit();
    tx = (view.w - NET.width * zoom) / 2;
    ty = (view.h - NET.height * zoom) / 2;
    clampPan();
  }

  function updateBack() {
    if (!questionView || mode === "play" && Math.abs(zoom - questionView.zoom) < questionView.zoom * 0.08 && Math.abs(tx - questionView.tx) < 28 && Math.abs(ty - questionView.ty) < 28) {
      back.hidden = true;
      return;
    }
    back.hidden = false;
  }

  function ring(station) {
    var colors = station.lines.map(function (id) {
      return lineMap[id] ? lineMap[id].color : "#1b2437";
    });
    if (colors.length <= 1) return colors[0] || "#1b2437";
    var step = 100 / colors.length;
    return "conic-gradient(" + colors.map(function (color, index) {
      return color + " " + (index * step) + "% " + ((index + 1) * step) + "%";
    }).join(",") + ")";
  }

  function drawRails() {
    var ns = "http://www.w3.org/2000/svg";
    rails.setAttribute("width", String(NET.width));
    rails.setAttribute("height", String(NET.height));
    rails.setAttribute("viewBox", "0 0 " + NET.width + " " + NET.height);
    rails.replaceChildren();
    NET.lines.forEach(function (line) {
      line.paths.forEach(function (points) {
        var d = points.map(function (point, index) {
          return (index ? "L" : "M") + point[0] + " " + point[1];
        }).join(" ");
        ["rail-casing", "rail"].forEach(function (cls) {
          var path = document.createElementNS(ns, "path");
          path.setAttribute("d", d);
          path.setAttribute("class", cls);
          if (cls === "rail") path.setAttribute("stroke", line.color);
          rails.appendChild(path);
        });
      });
    });
  }

  function drawLegend() {
    legend.replaceChildren();
    var title = document.createElement("span");
    title.className = "legend-title";
    title.textContent = "上海地铁";
    legend.appendChild(title);
    var tailOrder = { pj: 19, mag: 20, air: 21 };
    var ordered = NET.lines.slice().sort(function (a, b) {
      var an = /^\d+$/.test(a.id) ? parseInt(a.id, 10) : (tailOrder[a.id] || 30);
      var bn = /^\d+$/.test(b.id) ? parseInt(b.id, 10) : (tailOrder[b.id] || 30);
      return an - bn;
    });
    ordered.forEach(function (line) {
      var span = document.createElement("span");
      var swatch = document.createElement("i");
      swatch.style.background = line.color;
      swatch.setAttribute("aria-hidden", "true");
      span.title = line.name;
      span.appendChild(swatch);
      span.append(line.short);
      legend.appendChild(span);
    });
  }

  function drawDots() {
    dots.replaceChildren();
    stations.forEach(function (station) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "dot" + (station.lines.length > 1 ? " is-transfer" : "");
      button.dataset.id = station.id;
      button.dataset.name = station.name;
      button.style.left = station.x + "px";
      button.style.top = station.y + "px";
      button.style.setProperty("--c", lineMap[station.lines[0]] ? lineMap[station.lines[0]].color : "#1b2437");
      button.tabIndex = -1;
      button.setAttribute("aria-label", phrase(station.name));
      button.addEventListener("click", function () { onStation(station); });
      dots.appendChild(button);
    });
  }

  function desiredLabels() {
    var chosen = [];
    var seen = {};
    function add(station) {
      if (!station || seen[station.name]) return;
      chosen.push(station);
      seen[station.name] = true;
    }
    if (mode === "all") {
      quiz.forEach(function (name) {
        var station = primary(name);
        if (!station) return;
        if (chosen.some(function (other) { return pairZoom(other, station) > zoom * 1.04; })) return;
        add(station);
      });
      return chosen;
    }
    add(primary(target));
    company.forEach(function (station) {
      if (chosen.some(function (other) { return pairZoom(other, station) > zoom * 1.04; })) return;
      add(station);
    });
    return chosen;
  }

  function renderLabels() {
    var want = desiredLabels();
    var keep = {};
    want.forEach(function (station) { keep[station.id] = station; });
    Array.prototype.forEach.call(layer.querySelectorAll(".station"), function (button) {
      if (!keep[button.dataset.id]) button.remove();
    });
    want.forEach(function (station) {
      var button = layer.querySelector('.station[data-id="' + station.id + '"]');
      if (button) return;
      button = document.createElement("button");
      button.type = "button";
      button.className = "station";
      button.dataset.id = station.id;
      button.dataset.name = station.name;
      button.style.left = station.x + "px";
      button.style.top = station.y + "px";
      button.style.setProperty("--ring", ring(station));
      button.setAttribute("aria-label", phrase(station.name));
      var text = document.createElement("span");
      text.className = "station-name";
      text.textContent = station.name;
      button.appendChild(text);
      button.addEventListener("click", function () { onStation(station); });
      layer.appendChild(button);
    });
    var labeled = {};
    want.forEach(function (station) { labeled[station.id] = true; });
    Array.prototype.forEach.call(dots.querySelectorAll(".dot"), function (button) {
      if (labeled[button.dataset.id]) button.setAttribute("aria-hidden", "true");
      else button.removeAttribute("aria-hidden");
    });
  }

  function scheduleLabels() {
    window.clearTimeout(labelTimer);
    labelTimer = window.setTimeout(renderLabels, 60);
  }

  function clearHint() {
    hint.replaceChildren();
  }

  function showHint() {
    hint.replaceChildren();
    hint.append("再找一次，去");
    var strong = document.createElement("strong");
    strong.textContent = target;
    hint.append(strong);
    if (target.charAt(target.length - 1) !== "站") hint.append("站");
  }

  function clearMarks() {
    machine.querySelectorAll(".is-shaking, .is-right").forEach(function (node) {
      node.classList.remove("is-shaking", "is-right");
    });
  }

  function setLocked(next) {
    locked = next;
    machine.classList.toggle("is-locked", next);
  }

  function clearTicket() {
    ticketSlot.replaceChildren();
    trayHint.hidden = false;
  }

  function lineText(station) {
    var names = station.lines.map(function (id) {
      return lineMap[id] ? lineMap[id].name : id;
    });
    var full = names.join(" · ");
    if (full.length <= 18) return full;
    return station.lines.map(function (id) {
      return lineMap[id] ? lineMap[id].short : id;
    }).join(" · ");
  }

  function buildTicket(station) {
    var ticket = document.createElement("article");
    ticket.className = "ticket" + (station.name.length >= 5 ? " is-long" : "");
    ticket.setAttribute("aria-label", phrase(station.name) + "的票");

    var stripe = document.createElement("div");
    stripe.className = "ticket-stripe";
    var colors = station.lines.map(function (id) {
      return lineMap[id] ? lineMap[id].color : "#1b2437";
    });
    if (colors.length === 1) stripe.style.background = colors[0];
    else {
      var step = 100 / colors.length;
      stripe.style.background = "linear-gradient(to bottom," + colors.map(function (color, index) {
        return color + " " + (index * step) + "% " + ((index + 1) * step) + "%";
      }).join(",") + ")";
    }

    var main = document.createElement("div");
    main.className = "ticket-main";
    var label = document.createElement("p");
    label.className = "ticket-label";
    label.textContent = "地铁票";
    var dest = document.createElement("p");
    dest.className = "ticket-dest";
    var go = document.createElement("span");
    go.textContent = "去";
    var strong = document.createElement("strong");
    strong.textContent = station.name;
    dest.append(go, strong);
    if (station.name.charAt(station.name.length - 1) !== "站") {
      var stop = document.createElement("span");
      stop.textContent = "站";
      dest.append(stop);
    }
    var line = document.createElement("p");
    line.className = "ticket-line";
    line.textContent = lineText(station);
    main.append(label, dest, line);
    ticket.append(stripe, main);
    return ticket;
  }

  function showTicket(station) {
    var ticket = buildTicket(station);
    ticketSlot.replaceChildren(ticket);
    trayHint.hidden = true;
    void ticket.offsetWidth;
    ticket.classList.add("is-out");
  }

  function pickVoice() {
    if (!window.speechSynthesis) return null;
    var voices = window.speechSynthesis.getVoices();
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
    if (!window.speechSynthesis || testing) return;
    var utter = new SpeechSynthesisUtterance(text);
    utter.lang = "zh-CN";
    utter.rate = 0.86;
    utter.pitch = 1.02;
    var voice = pickVoice();
    if (voice) utter.voice = voice;
    utter.onstart = function () { replay.classList.add("is-speaking"); };
    utter.onend = function () { replay.classList.remove("is-speaking"); };
    utter.onerror = function () { replay.classList.remove("is-speaking"); };
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utter);
  }

  function unlockAudio() {
    var AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    if (!audioCtx) audioCtx = new AudioContext();
    if (audioCtx.state === "suspended") audioCtx.resume();
  }

  function chime() {
    if (!audioCtx) return;
    var now = audioCtx.currentTime;
    [523.25, 659.25].forEach(function (freq, index) {
      var osc = audioCtx.createOscillator();
      var gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      var start = now + index * 0.09;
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

  function pick(previous) {
    var name = quiz[Math.floor(Math.random() * quiz.length)];
    var guard = 0;
    while (previous && name === previous && guard < 8) {
      name = quiz[Math.floor(Math.random() * quiz.length)];
      guard += 1;
    }
    return name;
  }

  function startRound(name) {
    window.clearTimeout(rewardTimer);
    window.clearTimeout(awayTimer);
    setLocked(false);
    clearMarks();
    clearHint();
    clearTicket();
    misses = 0;
    replay.classList.remove("is-invite");
    if (unlocked) replay.textContent = "再听一次";
    target = name || pick(target);
    var station = primary(target);
    targetName.textContent = target;
    targetName.classList.toggle("is-long", target.length >= 5);
    targetTail.hidden = target.charAt(target.length - 1) === "站";
    company = chooseCompany(station);
    frameCompany();
    renderLabels();
    updateBack();
    if (unlocked) speak(phrase(target));
  }

  function markName(name, cls) {
    machine.querySelectorAll('[data-name="' + name + '"]').forEach(function (node) {
      node.classList.add(cls);
    });
  }

  function shake(station) {
    machine.querySelectorAll('[data-id="' + station.id + '"]').forEach(function (node) {
      node.classList.remove("is-shaking");
      void node.offsetWidth;
      node.classList.add("is-shaking");
    });
  }

  function succeed(station) {
    setLocked(true);
    clearHint();
    markName(station.name, "is-right");
    tickets += 1;
    count.textContent = "已经拿到 " + tickets + " 张票";
    showTicket(station);
    chime();
    if (testing) return;
    rewardTimer = window.setTimeout(function () {
      var ticket = ticketSlot.querySelector(".ticket");
      if (!ticket) {
        startRound();
        return;
      }
      ticket.classList.add("is-away");
      awayTimer = window.setTimeout(function () { startRound(); }, 280);
    }, 3000);
  }

  function onStation(station) {
    if (dragged || locked || !target) return;
    unlockAudio();
    var first = !unlocked;
    markHeard();
    if (station.name === target) {
      succeed(station);
      return;
    }
    misses += 1;
    showHint();
    shake(station);
    if (first || misses === 2) speak(phrase(target));
    if (misses >= 2) replay.classList.add("is-invite");
  }

  function zoomAt(clientX, clientY, next) {
    next = clampZoom(next);
    var rect = viewport.getBoundingClientRect();
    var px = clientX - rect.left;
    var py = clientY - rect.top;
    var wx = (px - tx) / zoom;
    var wy = (py - ty) / zoom;
    zoom = next;
    tx = px - wx * zoom;
    ty = py - wy * zoom;
    clampPan();
  }

  function pointerPos() {
    return Array.from(pointers.values());
  }

  viewport.addEventListener("pointerdown", function (event) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 1) {
      pan = { id: event.pointerId, x: event.clientX, y: event.clientY, tx: tx, ty: ty, moved: 0 };
      pinch = null;
    } else if (pointers.size === 2) {
      pan = null;
      var pair = pointerPos();
      var dist = Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y) || 1;
      var cx = (pair[0].x + pair[1].x) / 2;
      var cy = (pair[0].y + pair[1].y) / 2;
      var rect = viewport.getBoundingClientRect();
      pinch = {
        dist: dist,
        zoom: zoom,
        wx: (cx - rect.left - tx) / zoom,
        wy: (cy - rect.top - ty) / zoom,
      };
    }
    if (pointers.size === 2) viewport.setPointerCapture(event.pointerId);
  });

  viewport.addEventListener("pointermove", function (event) {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size >= 2 && pinch) {
      var pair = pointerPos();
      var dist = Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y) || 1;
      var cx = (pair[0].x + pair[1].x) / 2;
      var cy = (pair[0].y + pair[1].y) / 2;
      var next = clampZoom(pinch.zoom * (dist / pinch.dist));
      var rect = viewport.getBoundingClientRect();
      zoom = next;
      tx = cx - rect.left - pinch.wx * zoom;
      ty = cy - rect.top - pinch.wy * zoom;
      clampPan();
      dragged = true;
      return;
    }
    if (!pan || pan.id !== event.pointerId) return;
    var dx = event.clientX - pan.x;
    var dy = event.clientY - pan.y;
    pan.moved = Math.max(pan.moved, Math.hypot(dx, dy));
    if (pan.moved > 7) {
      dragged = true;
      if (!viewport.hasPointerCapture(event.pointerId)) viewport.setPointerCapture(event.pointerId);
      tx = pan.tx + dx;
      ty = pan.ty + dy;
      clampPan();
      viewport.classList.add("is-grabbing");
    }
  });

  function endPointer(event) {
    pointers.delete(event.pointerId);
    if (pan && pan.id === event.pointerId) pan = null;
    if (pointers.size < 2) pinch = null;
    viewport.classList.remove("is-grabbing");
    if (pointers.size === 0 && dragged) {
      scheduleLabels();
      updateBack();
      window.setTimeout(function () { dragged = false; }, 0);
    }
  }

  viewport.addEventListener("pointerup", endPointer);
  viewport.addEventListener("pointercancel", endPointer);
  window.addEventListener("pointerup", endPointer);
  window.addEventListener("pointercancel", endPointer);

  viewport.addEventListener("wheel", function (event) {
    event.preventDefault();
    var factor = event.deltaY < 0 ? 1.18 : 1 / 1.18;
    zoomAt(event.clientX, event.clientY, zoom * factor);
    scheduleLabels();
    updateBack();
  }, { passive: false });

  zoomIn.addEventListener("click", function () {
    var rect = viewport.getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, zoom * 1.28);
    scheduleLabels();
    updateBack();
  });

  zoomOut.addEventListener("click", function () {
    var rect = viewport.getBoundingClientRect();
    zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, zoom / 1.28);
    scheduleLabels();
    updateBack();
  });

  zoomFit.addEventListener("click", function () {
    frameWorld();
    renderLabels();
    updateBack();
  });

  back.addEventListener("click", function () {
    mode = "play";
    if (questionView) {
      zoom = questionView.zoom;
      tx = questionView.tx;
      ty = questionView.ty;
      clampPan();
    } else {
      frameCompany();
    }
    renderLabels();
    updateBack();
  });

  replay.addEventListener("click", function () {
    unlockAudio();
    markHeard();
    if (target) speak(phrase(target));
  });

  if (window.speechSynthesis && !testing) {
    window.speechSynthesis.getVoices();
    window.speechSynthesis.addEventListener("voiceschanged", function () {
      window.speechSynthesis.getVoices();
    });
  }

  function runTests() {
    var log = [];
    function assert(cond, msg) {
      log.push((cond ? "ok " : "FAIL ") + msg);
    }
    assert(stations.length >= 400, "stations " + stations.length);
    assert(NET.lines.length === 21, "lines " + NET.lines.length);
    assert(quiz.length >= 40, "quiz " + quiz.length);
    quiz.forEach(function (name) {
      if (!primary(name)) log.push("FAIL missing " + name);
    });
    var square = primary("人民广场");
    assert(square && square.lines.indexOf("1") !== -1 && square.lines.indexOf("2") !== -1 && square.lines.indexOf("8") !== -1, "人民广场 lines " + (square && square.lines.join("/")));
    var disney = primary("迪士尼");
    assert(disney && disney.lines.indexOf("11") !== -1, "迪士尼");
    var xinzhuang = primary("莘庄");
    assert(xinzhuang && xinzhuang.lines.indexOf("1") !== -1 && xinzhuang.lines.indexOf("5") !== -1, "莘庄");
    var longyang = primary("龙阳路");
    assert(longyang && longyang.lines.indexOf("mag") !== -1 && longyang.lines.indexOf("2") !== -1 && longyang.lines.indexOf("16") !== -1, "龙阳路 " + (longyang && longyang.lines.join("/")));
    var line4 = NET.lines.filter(function (line) { return line.id === "4"; })[0];
    var loop = line4.paths[0];
    assert(loop[0][0] === loop[loop.length - 1][0] && loop[0][1] === loop[loop.length - 1][1], "4号线闭合");
    assert(phrase("人民广场") === "去人民广场站", phrase("人民广场"));
    assert(phrase("上海火车站") === "去上海火车站", phrase("上海火车站"));
    ["人民广场", "滴水湖", "虹桥火车站", "徐家汇", "迪士尼"].forEach(function (name) {
      startRound(name);
      var names = company.map(function (station) { return station.name; }).join("、");
      assert(company.length >= 2, name + " 同伴 " + company.length + " " + names);
      assert(company[0].name === name, name + " 在画面里");
      var far = company.some(function (station) {
        return Math.hypot(station.x - company[0].x, station.y - company[0].y) > 420;
      });
      assert(!far, name + " 同伴离得太远 " + names);
      assert(placement(company).zoom > worldFit() * 2.4, name + " 没有放大到附近 " + placement(company).zoom.toFixed(2));
      var place = placement(company);
      var overlapped = false;
      company.forEach(function (a, i) {
        company.forEach(function (b, j) {
          if (j <= i) return;
          if (pairZoom(a, b) > place.zoom * 1.06) overlapped = true;
        });
      });
      assert(!overlapped, name + " 站名不叠在一起");
    });
    startRound("人民广场");
    var before = tickets;
    onStation(primary("徐家汇"));
    assert(tickets === before, "点错不加票");
    assert(hint.textContent.indexOf("再找一次") !== -1, "点错有提示 " + hint.textContent);
    assert(hint.textContent.indexOf("人民广场") !== -1, "提示里有站名");
    onStation(primary("人民广场"));
    assert(tickets === before + 1, "点对加一票");
    assert(ticketSlot.textContent.indexOf("人民广场") !== -1, "票上有站名");
    assert(ticketSlot.textContent.indexOf("1号线") !== -1, "票上有线路 " + ticketSlot.querySelector(".ticket-line").textContent);
    var failed = log.filter(function (line) { return line.indexOf("FAIL") === 0; });
    document.documentElement.dataset.test = failed.length ? "fail" : "pass";
    document.documentElement.dataset.detail = log.join(" | ");
  }

  drawRails();
  drawDots();
  drawLegend();

  function boot() {
    if (testing) {
      runTests();
      return;
    }
    var first = requested && quizSet[requested] ? requested : pick("");
    startRound(first);
    if (params.get("view") === "all") {
      frameWorld();
      renderLabels();
      updateBack();
    }
  }

  if (viewport.clientWidth > 0) boot();
  else window.addEventListener("load", boot);

  window.addEventListener("resize", function () {
    if (!target) return;
    if (mode === "all") frameWorld();
    else frameCompany();
    renderLabels();
    updateBack();
  });
})();
