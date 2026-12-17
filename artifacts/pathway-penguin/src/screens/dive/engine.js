import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { DrawSVGPlugin } from "gsap/DrawSVGPlugin";
import Lenis from "lenis";
import { callApi } from "../../lib/api.js";
import { ICONS, TIERS, WATER, esc } from "./tiers.js";

gsap.registerPlugin(ScrollTrigger, DrawSVGPlugin);

const SURF = 1100, PX = 1.5, MAXD = 3000;
const yOf = (m) => SURF + m * PX;
const SCREENS = ["p-start", "p-board", "brand", "hud", "you", "p-q", "bar", "p-rev", "next", "res"];

/**
 * Runs the Dive game on the markup rendered by DiveScreen. All marking, tiers and depth come
 * from the server: the browser only plays the animation and shows what it is told.
 * Returns { destroy }, which stops every timer, tween and scroller.
 */
export function createDive({ root, user, onExit }) {
  const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const T = (s) => (RM ? 0 : s);
  const $ = (id) => root.querySelector("#" + id);
  const all = (sel) => Array.from(root.querySelectorAll(sel));
  const cssv = (n) => parseFloat(getComputedStyle(root).getPropertyValue(n));
  const tierColor = (k) => getComputedStyle(root).getPropertyValue("--" + k).trim();

  let dead = false;
  let papers = [], paperId = null, yearGroup = null;
  let G = null, diveId = null;
  let idx = 0, depth = 0, marks = 0, log = [];
  let raf = 0, tStart = 0, tTotal = 20, answered = false, lenis = null, lenisTick = null, bob = null;
  let camMode = "start", boardTab = "year", busy = false;
  const shown = { value: 0 };
  const tweens = [];
  const track = (t) => { tweens.push(t); return t; };

  const world = $("world"), pip = $("pip"), ans = $("dive-ans"), pq = $("p-q"), bar = $("bar");

  /* ---------- the ocean ---------- */
  function buildWorld() {
    const H = yOf(MAXD) + 800;
    world.style.height = H + "px";
    const stops = [[0, "#f3f9fd"], [SURF - 200, "#e2f1fa"]].concat(WATER.map(([m, c]) => [yOf(m), c]), [[H, "#06172a"]]);
    world.style.background = `linear-gradient(180deg in oklch,${stops.map((s) => `${s[1]} ${s[0]}px`).join(",")})`;
    let h = "";
    [[12, SURF - 420, 120, 34], [62, SURF - 560, 90, 26], [80, SURF - 330, 140, 38]].forEach((c) => (h += `<div class="cloud" style="left:${c[0]}%;top:${c[1]}px;width:${c[2]}px;height:${c[3]}px"></div>`));
    h += `<div class="waterline" style="top:${SURF - 2}px"></div>`;
    h += `<svg class="berg" style="left:calc(max(20px,8vw) - 52px);top:${SURF - 26}px" viewBox="0 0 170 120"><path d="M8 28 L36 6 L76 2 L118 10 L162 28 Z" fill="#ffffff"/><path d="M8 28 L162 28 L150 70 L112 110 L60 116 L22 84 Z" fill="#d9eef9" opacity=".75"/><path d="M36 6 L60 28 L8 28 Z" fill="#eef7fd"/></svg>`;
    [[200, "Twilight zone", "Light starts to fade"], [1000, "Midnight zone", "No sunlight reaches here"], [2000, "The abyss", "Almost nobody gets here"]].forEach((z) => {
      h += `<div class="zone" style="top:${yOf(z[0]) + 18}px;color:${z[0] < 600 ? "#1a3a4f" : "#e6f3fa"}">${z[1]}<span>${z[2]}</span></div>`;
    });
    for (let m = 0; m <= MAXD; m += 100) {
      const big = m % 500 === 0, col = m < 500 ? "#1a3a4f" : "#e6f3fa";
      h += `<i class="rt${big ? " big" : ""}" style="top:${yOf(m)}px;color:${col}"></i>`;
      if (big) h += `<span class="rl" style="top:${yOf(m)}px;color:${col}">${m} m</span>`;
    }
    const rnd = (a, b) => a + Math.random() * (b - a);
    for (let m = 150; m < MAXD; m += rnd(220, 380)) {
      const left = Math.random() < 0.5, ht = rnd(120, 220), col = m < 700 ? "rgb(44 156 116 / .35)" : "rgb(140 220 200 / .12)";
      h += `<svg class="kelp" style="${left ? "left" : "right"}:${left ? rnd(0, 4) + "%" : rnd(60, 80) + "px"};top:${yOf(m) - ht}px;height:${ht}px;width:40px;animation-delay:${-rnd(0, 7)}s" viewBox="0 0 40 200" preserveAspectRatio="none"><path d="M20 200 C 4 160, 36 130, 18 90 S 30 30, 20 0" stroke="${col}" stroke-width="9" fill="none" stroke-linecap="round"/><path d="M22 160 C 34 150, 36 140, 30 128 M18 110 C 6 100, 4 92, 10 80" stroke="${col}" stroke-width="6" fill="none" stroke-linecap="round"/></svg>`;
    }
    for (let m = 60; m < MAXD; m += rnd(90, 170)) {
      const s = rnd(14, 30), col = m < 600 ? "rgb(26 58 79 / .18)" : "rgb(230 243 250 / .16)", dir = Math.random() < 0.5 ? 1 : -1;
      h += `<svg class="fish" style="left:${rnd(5, 80)}%;top:${yOf(m)}px;width:${s}px;--dx:${dir * rnd(60, 160)}px;animation-duration:${rnd(14, 26)}s" viewBox="0 0 24 14"><g transform="${dir < 0 ? "scale(-1,1) translate(-24,0)" : ""}"><path d="M2 7c4-6 11-6 15-2l5-3v10l-5-3c-4 4-11 4-15-2z" fill="${col}"/></g></svg>`;
    }
    world.innerHTML = h;
  }

  /* ---------- camera + pip ---------- */
  const vh = (p) => (innerHeight * p) / 100;
  const camY = (mode, d) => (mode === "dive" ? vh(cssv("--swim")) + 30 - (yOf(d) + 70) : vh(cssv("--surf")) - SURF);
  const pipIceTop = () => vh(cssv("--surf")) - pip.offsetHeight + 8;
  const pipSwimTop = () => vh(cssv("--swim"));
  function placeStatic() {
    if (dead) return;
    gsap.set(world, { y: camY(camMode, depth || 0) });
    gsap.set(pip, { top: camMode === "dive" ? pipSwimTop() : pipIceTop() });
    gsap.set($("you"), { top: pipSwimTop() + 24 });
  }
  function startBob() { if (RM) return; bob = gsap.to(pip, { y: -8, duration: 1.6, ease: "sine.inOut", yoyo: true, repeat: -1 }); }
  function stopBob() { if (bob) { bob.kill(); bob = null; } gsap.set(pip, { y: 0 }); }

  function bubbles(n) {
    if (RM) return;
    const p = pip.getBoundingClientRect();
    for (let i = 0; i < n; i++) {
      const b = document.createElement("i"), s = 4 + Math.random() * 9;
      b.className = "bub";
      Object.assign(b.style, { width: s + "px", height: s + "px", left: p.left + p.width * 0.6 + Math.random() * 24 + "px", top: p.top + 10 + Math.random() * 30 + "px" });
      root.appendChild(b);
      gsap.to(b, { y: -120 - Math.random() * 60, x: (Math.random() - 0.5) * 30, autoAlpha: 0, duration: 1.6 + Math.random(), delay: i * 0.07, ease: "power1.out", onComplete: () => b.remove() });
    }
  }

  /* ---------- screens ---------- */
  function showOnly(ids) { SCREENS.forEach((id) => { $(id).hidden = !ids.includes(id); }); }
  function enter(el, delay = 0) { return track(gsap.from(el, { autoAlpha: 0, y: 16, duration: T(0.6), delay: T(delay), ease: "expo.out", clearProps: "opacity,visibility" })); }

  const selected = () => papers.find((p) => p.id === paperId);

  function drawStart() {
    const name = user?.username ? `, ${esc(user.username)}` : "";
    $("t-start").innerHTML = `Ready to dive${name}?`;
    const sel = selected();
    $("who").textContent = yearGroup ? `Year ${yearGroup}${sel ? " · " + sel.board : ""}` : sel ? sel.board : "";
    const box = $("subjects");
    box.innerHTML = papers.map((p) =>
      `<button type="button" class="opt" data-id="${p.id}" aria-pressed="${p.id === paperId}"><b>${esc(p.subject)}</b><span class="small">${esc(p.board)} · ${esc(p.name)} · ${p.questions} questions</span></button>`).join("");
    box.querySelectorAll(".opt").forEach((b) => { b.onclick = () => { paperId = Number(b.dataset.id); drawStart(); }; });
    $("go").disabled = !sel || busy;
  }

  async function loadPapers() {
    $("startMsg").textContent = "Finding papers…";
    const d = await callApi("/api/dive/papers").catch(() => ({ error: "Couldn't reach the server. Check your connection and try again." }));
    if (dead) return;
    if (d.error) { $("startMsg").textContent = d.error; $("go").disabled = true; return; }
    papers = d.papers; yearGroup = d.yearGroup;
    if (!papers.length) { $("startMsg").textContent = "No papers are ready yet. Check back soon."; return; }
    if (!paperId || !selected()) paperId = papers[0].id;
    $("startMsg").textContent = "";
    drawStart();
  }

  function toStart() {
    camMode = "start"; stopBob();
    track(gsap.to(world, { y: camY("start", 0), duration: T(1.2), ease: "expo.inOut" }));
    track(gsap.to(pip, { top: pipIceTop(), rotate: 0, duration: T(0.9), ease: "power3.out" }));
    showOnly(["p-start", "brand"]); enter($("p-start"), 0.3);
  }

  async function start() {
    if (busy || !selected()) return;
    busy = true; $("go").disabled = true; $("again").disabled = true;
    $("startMsg").textContent = "";
    const d = await callApi("/api/dive/start", { method: "POST", body: { paperId } }).catch(() => ({ error: "Couldn't reach the server. Check your connection and try again." }));
    busy = false; $("go").disabled = false; $("again").disabled = false;
    if (dead) return;
    if (d.error) {
      $("startMsg").textContent = d.error;
      if (!$("res").hidden) { leaveResults(); toStart(); $("startMsg").textContent = d.error; }
      return;
    }
    const sel = selected();
    G = { name: sel.subject, paper: sel.name, qs: d.questions };
    diveId = d.diveId;
    idx = 0; depth = 0; marks = 0; log = []; shown.value = 0;
    $("hDepth").textContent = "0 m"; $("hMarks").textContent = "0";
    showOnly(["hud", "you"]); drawPips();
    camMode = "dive";
    const tl = track(gsap.timeline({ onComplete: () => { if (dead) return; startBob(); ask(); } }));
    tl.to(pip, { top: pipIceTop() - 34, duration: T(0.28), ease: "power2.out" })
      .to(pip, { top: pipSwimTop(), rotate: -12, duration: T(0.7), ease: "power2.in" })
      .to(world, { y: camY("dive", 0), duration: T(1.2), ease: "expo.inOut" }, "<")
      .call(() => bubbles(10), null, "-=0.6")
      .from($("hud"), { autoAlpha: 0, y: -12, duration: T(0.5), ease: "expo.out", clearProps: "all" }, "-=0.5");
  }

  function drawPips() {
    $("pips").innerHTML = G.qs.map((_, i) => {
      const l = log[i]; let c = "";
      if (l) c = l.got ? TIERS[l.tier].key : "miss"; else if (i === idx) c = "cur";
      return `<i class="${c}"></i>`;
    }).join("");
    $("hCount").innerHTML = `<span class="subj">${esc(G.name)} · </span>${Math.min(idx + 1, G.qs.length)} of ${G.qs.length}`;
  }

  /* ---------- question ---------- */
  function ask() {
    const q = G.qs[idx]; answered = false;
    drawPips();
    $("qText").textContent = q.text;
    $("qMarks").textContent = `${q.marks} mark${q.marks > 1 ? "s" : ""}`;
    ans.value = "";
    showOnly(["hud", "you", "p-q", "bar"]);
    enter(pq); enter(bar, 0.08);
    ans.focus({ preventScroll: true });
    tTotal = q.seconds; tStart = performance.now();
    // Tell the server the question is on screen: it keeps its own clock for the speed bonus.
    callApi(`/api/dive/${diveId}/shown`, { method: "POST", body: { position: idx } }).catch(() => {});
    tick();
  }
  function tick() {
    if (dead) return;
    const left = Math.max(0, tTotal - (performance.now() - tStart) / 1000), pct = left / tTotal;
    $("ring").style.strokeDashoffset = (1 - pct) * 100;
    $("timer").classList.toggle("low", pct < 0.3);
    $("tnum").textContent = Math.ceil(left);
    if (left <= 0) { lockIn(true); return; }
    raf = requestAnimationFrame(tick);
  }

  async function lockIn(expired = false) {
    if (answered || dead) return;
    answered = true; cancelAnimationFrame(raf);
    const q = G.qs[idx], raw = ans.value.trim(), pos = idx;
    const secs = Math.min(tTotal, (performance.now() - tStart) / 1000);
    const qr = pq.getBoundingClientRect();
    track(gsap.to([pq, bar], { autoAlpha: 0, y: -10, duration: T(0.25), ease: "power2.in" }));

    const r = await callApi(`/api/dive/${diveId}/answer`, {
      method: "POST", body: { position: pos, answer: raw, seconds: Math.round(secs * 100) / 100, expired },
    }).catch(() => ({ error: "Couldn't reach the server. Check your connection and press Dive to try again." }));
    if (dead) return;
    if (r.error) {
      // Nothing was saved: put the question back so the answer is not lost.
      gsap.killTweensOf([pq, bar]); gsap.set([pq, bar], { autoAlpha: 1, y: 0 });
      $("qMarks").textContent = r.error; answered = false; ans.focus({ preventScroll: true });
      return;
    }

    const Ti = r.tier >= 0 ? TIERS[r.tier] : null, gain = r.gainM, before = depth;
    depth = r.depthM; marks = r.totalMarks;
    log.push({ q, raw, got: r.marks, marks: r.maxMarks, tier: r.tier, secs: r.seconds, gain, points: r.points, answerId: r.answerId, timedOut: r.timedOut, challenged: false });
    $("hMarks").textContent = marks;
    showOnly(["hud", "you"]);
    gsap.killTweensOf([pq, bar]); gsap.set([pq, bar], { autoAlpha: 1, y: 0 });

    const tl = track(gsap.timeline({ onComplete: () => { if (!dead) reveal(q, r, Ti, gain, raw); } }));
    tl.to({}, { duration: T(0.25) }, 0);
    if (raw) {
      const d = document.createElement("div"); d.className = "drop"; d.textContent = raw;
      d.style.top = qr.bottom - 24 + "px"; root.appendChild(d); gsap.set(d, { xPercent: -50 });
      if (gain) tl.fromTo(d, { y: 0, rotate: 0 }, { y: 260, rotate: 10, autoAlpha: 0, duration: T(1.2), ease: "power2.in", onComplete: () => d.remove() }, 0.1);
      else tl.to(d, { x: "+=10", duration: T(0.06), repeat: 5, yoyo: true, ease: "none" }, 0.1).to(d, { autoAlpha: 0, duration: T(0.3), onComplete: () => d.remove() });
    }
    if (gain) {
      tl.to(world, { y: camY("dive", depth), duration: T(1.5), ease: "expo.inOut" }, 0.15)
        .to(shown, { value: depth, duration: T(1.5), ease: "expo.inOut", onUpdate: () => { $("hDepth").textContent = Math.round(shown.value).toLocaleString() + " m"; } }, 0.15)
        .call(() => bubbles(12), null, 0.2)
        .call(() => zoneToast(before, depth), null, 1);
    }
    drawPips();
  }

  function zoneToast(a, b) {
    [[200, "The twilight zone"], [1000, "The midnight zone"], [2000, "The abyss"]].forEach(([m, n]) => {
      if (a < m && b >= m) { const t = $("toast"); t.textContent = n; track(gsap.timeline().to(t, { opacity: 1, duration: T(0.5) }).to(t, { opacity: 0, duration: T(0.6) }, "+=2")); }
    });
  }

  function reveal(q, r, Ti, gain, raw) {
    const ico = $("rIco");
    if (Ti) { ico.style.background = tierColor(Ti.key); ico.style.color = "#fff"; ico.innerHTML = ICONS[Ti.key]; $("rName").textContent = Ti.name; }
    else { ico.style.background = "var(--bad-l)"; ico.style.color = "var(--bad)"; ico.innerHTML = ICONS.miss; $("rName").textContent = r.timedOut || !raw ? "Out of air" : "No marks"; }
    $("rQuote").textContent = raw ? `“${raw}”` : ""; $("rQuote").hidden = !raw;
    $("rGain").textContent = Ti ? `+${r.marks} mark${r.marks > 1 ? "s" : ""} · ${gain} m deeper` : `0 out of ${q.marks}`;
    $("rGain").style.color = Ti ? "var(--blue-d)" : "var(--bad)";
    $("ms").innerHTML = r.points.map((p) => {
      const t = TIERS[p.tier];
      return `<li class="${p.hit ? "hit" : ""}">${p.hit ? ICONS.check : '<span class="ck"></span>'}<span>${esc(p.label)}${p.marks > 1 ? ` (${p.marks} marks)` : ""}</span><span class="tier" style="color:${tierColor(t.key)}"><i style="background:${tierColor(t.key)}"></i>${t.name}${p.missPct !== null ? ` · ${p.missPct}% miss` : ""}</span></li>`;
    }).join("");
    const ch = $("challenge"); ch.hidden = !(raw && r.marks < q.marks && !r.timedOut); ch.disabled = false; ch.textContent = "Challenge this mark";
    const last = idx === G.qs.length - 1;
    $("next").innerHTML = last ? `Surface ${ICONS.up}` : `Descend ${ICONS.down}`;
    showOnly(["hud", "you", "p-rev", "next"]);
    enter($("p-rev")); enter($("next"), 0.1);
    if (Ti) track(gsap.from($("rIco"), { scale: 0.5, rotate: -12, duration: T(0.6), ease: "back.out(2)" }));
    $("next").focus({ preventScroll: true });
  }

  async function challenge() {
    const l = log[idx], ch = $("challenge");
    if (!l || ch.disabled) return;
    ch.disabled = true; ch.textContent = "Sending…";
    const d = await callApi(`/api/dive/answers/${l.answerId}/challenge`, { method: "POST" }).catch(() => ({ error: "x" }));
    if (dead) return;
    if (d.error) { ch.disabled = false; ch.textContent = "Couldn't send. Try again"; return; }
    l.challenged = true; ch.textContent = "Flagged for review";
  }

  /* ---------- surfacing ---------- */
  function surface() {
    showOnly(["hud"]);
    camMode = "start"; stopBob();
    const tl = track(gsap.timeline());
    tl.to($("hud"), { autoAlpha: 0, duration: T(0.3), onComplete: () => { $("hud").hidden = true; gsap.set($("hud"), { clearProps: "all" }); } })
      .call(() => bubbles(16), null, 0)
      .to(world, { y: camY("start", 0), duration: T(2), ease: "expo.inOut" }, 0)
      .to(pip, { top: pipIceTop() - 40, rotate: 0, duration: T(1.6), ease: "expo.inOut" }, 0.2)
      .to(pip, { top: pipIceTop(), duration: T(0.5), ease: "bounce.out" })
      .call(() => { if (dead) return; showOnly(["res"]); buildResults(); initScroll(); animateResults(); });
  }

  function buildResults() {
    const tm = log.reduce((a, l) => a + l.marks, 0), deep = log.filter((l) => l.got && l.tier >= 2).length;
    $("rLine").innerHTML = `${marks} out of ${tm} marks.<br>${depth.toLocaleString()} m down.`;
    $("rSubj").textContent = `${marks === tm ? "Full marks, nice one." : marks >= tm / 2 ? "Nice dive." : "Pip knows you can go deeper."} ${G.name} · ${G.paper}`;
    const avg = (log.reduce((a, l) => a + l.secs, 0) / log.length).toFixed(1);
    $("statline").innerHTML = `<b>${avg}s</b> average answer · <b>${deep}</b> point${deep === 1 ? "" : "s"} most students miss`;
    renderBoards();
    drawProfile();
    $("logList").innerHTML = log.map((l) => {
      const t = l.got ? TIERS[l.tier] : null;
      const easiest = l.points.slice().sort((a, b) => a.tier - b.tier)[0];
      const a = l.raw ? `You said “${esc(l.raw)}” · ${l.got}/${l.marks}` : `No answer · 0/${l.marks}`;
      return `<li>
      <span class="lt ${t ? "" : "miss"}" style="${t ? `background:${tierColor(t.key)}` : ""}" role="img" aria-label="${t ? t.name : "No marks"}">${t ? ICONS[t.key] : ICONS.miss}</span>
      <div><p class="lq">${esc(l.q.text)}</p><p class="la">${a}${l.got < l.marks && easiest ? ` · Mark scheme: ${esc(easiest.label)}` : ""}</p>${l.challenged ? '<p class="lc">Mark challenged, flagged for review</p>' : ""}</div>
      <span class="lm num ${l.gain ? "" : "miss"}">${l.gain ? "+" + l.gain + " m" : "0 m"}</span>
    </li>`;
    }).join("");
  }

  function drawProfile() {
    const prof = $("prof");
    const W = Math.max(300, Math.round(prof.parentElement.clientWidth - 44)), H = W < 520 ? 240 : 300, L = W < 520 ? 60 : 64, R = W < 520 ? 104 : 140, Tp = 24, B = 24, n = log.length;
    const maxD = Math.max(depth, 400) * 1.08, x = (i) => L + (i * (W - L - R)) / n, y = (d) => Tp + (d / maxD) * (H - Tp - B);
    const stops = WATER.filter(([m]) => m <= maxD * 1.2).map(([m, c]) => `<stop offset="${Math.min(1, m / maxD).toFixed(3)}" stop-color="${c}"/>`).join("");
    let d = `M${x(0)} ${y(0)}`, cum = 0, dots = "";
    log.forEach((l, i) => {
      d += ` H${x(i + 1) - 14}`; cum += l.gain; d += ` L${x(i + 1)} ${y(cum)}`;
      const t = l.got ? TIERS[l.tier] : null;
      dots += t ? `<circle class="pd" cx="${x(i + 1)}" cy="${y(cum)}" r="7" fill="${tierColor(t.key)}" stroke="#fff" stroke-width="3"/>`
        : `<circle class="pd" cx="${x(i + 1)}" cy="${y(cum)}" r="6" fill="none" stroke="#fff" stroke-width="2.5" stroke-dasharray="3 3"/>`;
    });
    let grid = "";
    const step = maxD > 1500 ? 500 : 250;
    for (let m = step; m < maxD; m += step) {
      const c = m < 450 ? "#1a3a4f" : "#e6f3fa";
      grid += `<line x1="${L - 8}" x2="${W}" y1="${y(m)}" y2="${y(m)}" stroke="${c}" stroke-opacity=".18"/><text x="${L - 10}" y="${y(m) + 4}" text-anchor="end" font-size="12" font-weight="800" fill="${c}">${m} m</text>`;
    }
    const fy = y(cum), fc = cum < 450 ? "#1a3a4f" : "#ffffff";
    prof.setAttribute("viewBox", `0 0 ${W} ${H}`);
    prof.innerHTML = `
    <defs><linearGradient id="dive-wg" x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox">${stops}</linearGradient></defs>
    <rect x="0" y="0" width="${W}" height="${Tp}" fill="#e6f3fa"/>
    <rect x="0" y="${Tp}" width="${W}" height="${H - Tp}" fill="url(#dive-wg)"/>
    <path d="M0 ${Tp} H${W}" stroke="#fff" stroke-width="3" opacity=".8"/>
    ${grid}
    <path id="pline" d="${d}" fill="none" stroke="#fff" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>
    ${dots}
    <g id="pend"><text x="${x(n) + 16}" y="${fy - 2}" font-size="${W < 520 ? 22 : 30}" font-weight="900" fill="${fc}" id="pdepth" class="num">${cum.toLocaleString()} m</text>
    <text x="${x(n) + 16}" y="${fy + 18}" font-size="13" font-weight="800" fill="${fc}" opacity=".85">deepest point</text></g>`;
  }

  function animateResults() {
    const tl = track(gsap.timeline({ defaults: { ease: "expo.out" } }));
    tl.from(all(".sky > *"), { autoAlpha: 0, y: 18, duration: T(0.8), stagger: T(0.08), clearProps: "all" })
      .from(all(".dive-card"), { autoAlpha: 0, y: 24, duration: T(0.8), clearProps: "all" }, "-=0.5")
      .from($("pline"), { drawSVG: 0, duration: T(1.8), ease: "power2.inOut" }, "-=0.4")
      .from(all(".pd"), { scale: 0, transformOrigin: "50% 50%", duration: T(0.4), stagger: T(1.8 / log.length), ease: "back.out(3)" }, "<0.15")
      .from($("pend"), { autoAlpha: 0, x: -10, duration: T(0.6) }, "-=0.2")
      .from(all(".statline"), { autoAlpha: 0, y: 8, duration: T(0.6), clearProps: "all" }, "<");
    const c = { v: 0 };
    tl.to(c, { v: depth, duration: T(1), ease: "power3.out", onUpdate: () => { const e = $("pdepth"); if (e) e.textContent = Math.round(c.v).toLocaleString() + " m"; } }, "-=0.6");
  }

  /* Smooth scroll and reveals for the surfaced screen (Lenis driven by the GSAP ticker). */
  function initScroll() {
    const res = $("res"); res.scrollTop = 0;
    if (RM) return;
    lenis = new Lenis({ wrapper: res, content: $("resInner"), autoRaf: false });
    lenis.on("scroll", ScrollTrigger.update);
    lenisTick = (t) => lenis.raf(t * 1000);
    gsap.ticker.add(lenisTick); gsap.ticker.lagSmoothing(0);
    ScrollTrigger.batch(all(".log li"), {
      scroller: res, start: "top 92%", once: true,
      onEnter: (els) => gsap.from(els, { autoAlpha: 0, y: 16, duration: 0.8, stagger: 0.06, ease: "expo.out", clearProps: "all" }),
    });
    gsap.from(all(".log"), { autoAlpha: 0, y: 24, duration: 0.8, ease: "expo.out", clearProps: "all", scrollTrigger: { trigger: root.querySelector(".log"), scroller: res, start: "top 95%", once: true } });
    ScrollTrigger.refresh();
  }
  function stopScroll() {
    if (lenis) { gsap.ticker.remove(lenisTick); lenis.destroy(); lenis = null; }
    ScrollTrigger.getAll().forEach((s) => s.kill());
  }
  function leaveResults() { stopScroll(); $("res").hidden = true; }

  /* ---------- leaderboard: this week's best depth, top five plus your own place ---------- */
  async function boardHTML() {
    const tabs = `<div class="tabs" role="tablist" aria-label="Leaderboard"><button type="button" role="tab" aria-selected="${boardTab === "year"}" data-tab="year">Year ${yearGroup ?? ""}</button><button type="button" role="tab" aria-selected="${boardTab === "school"}" data-tab="school">School</button></div>`;
    const d = await callApi(`/api/dive/board?scope=${boardTab}`).catch(() => ({ error: "x" }));
    if (d.error) return tabs + `<p class="small lbnote">Couldn't load the board. Try again in a moment.</p>`;
    const row = (r, i) => `<li class="${r.userId === d.me?.userId ? "me" : ""}"><span class="rk num">${r.position ?? i + 1}</span><span class="nm">${esc(r.username)}${r.userId === d.me?.userId ? " (you)" : ""}</span><span class="dp num">${r.bestDepthM.toLocaleString()} m</span></li>`;
    let rows = d.board.map(row).join("");
    if (d.me && d.me.position > d.board.length) rows += `<li class="gap" aria-hidden="true">···</li>` + row(d.me);
    const note = !d.me ? `<p class="small lbnote">Finish a dive to get on the board.</p>` : "";
    const empty = !d.board.length ? `<p class="small lbnote">Nobody has dived this week yet. Be the first.</p>` : "";
    return tabs + (rows ? `<ol class="lb">${rows}</ol>` : "") + (rows ? note : empty);
  }
  async function renderBoards() {
    const slots = all("[data-board]");
    const html = await boardHTML();
    if (dead) return;
    slots.forEach((el) => {
      el.innerHTML = html;
      el.querySelectorAll("[data-tab]").forEach((t) => {
        t.onclick = async () => { boardTab = t.dataset.tab; await renderBoards(); if (!dead) el.querySelector(`[data-tab="${boardTab}"]`)?.focus(); };
      });
    });
  }

  /* ---------- wiring ---------- */
  const on = (el, ev, fn) => { el.addEventListener(ev, fn); return () => el.removeEventListener(ev, fn); };
  const offs = [
    on($("go"), "click", start),
    on($("again"), "click", () => { leaveResults(); start(); }),
    on($("finish"), "click", () => { leaveResults(); onExit?.(); }),
    on($("quit"), "click", () => { cancelAnimationFrame(raf); toStart(); }),
    on($("brand"), "click", () => onExit?.()),
    on($("bar"), "submit", (e) => { e.preventDefault(); lockIn(false); }),
    on($("challenge"), "click", challenge),
    on($("next"), "click", () => { idx++; if (idx < G.qs.length) ask(); else surface(); }),
    on($("openBoard"), "click", () => { renderBoards(); showOnly(["p-board", "brand"]); enter($("p-board")); }),
    on($("closeBoard"), "click", () => { showOnly(["p-start", "brand"]); enter($("p-start")); }),
    on($("share"), "click", async () => {
      const b = $("share");
      const txt = `Pathway Penguin Dive · ${G.name}\n${depth.toLocaleString()} m\n` + log.map((l) => (l.got ? TIERS[l.tier].sq : "⬜")).join("");
      try { await navigator.clipboard.writeText(txt); b.textContent = "Copied"; } catch { b.textContent = "Couldn't copy"; }
      setTimeout(() => { if (!dead) b.textContent = "Share"; }, 2000);
    }),
    on(window, "resize", placeStatic),
  ];

  buildWorld();
  if (pip.complete) placeStatic(); else offs.push(on(pip, "load", placeStatic));
  showOnly(["p-start", "brand"]);
  gsap.set(all(".panel,.bar,.next"), { xPercent: -50 }); // centred; GSAP owns these transforms
  placeStatic();
  drawStart();
  loadPapers();
  document.fonts?.ready.then(() => { if (!dead) ScrollTrigger.refresh(); });

  return {
    destroy() {
      dead = true;
      cancelAnimationFrame(raf);
      offs.forEach((f) => f());
      stopScroll();
      stopBob();
      tweens.forEach((t) => t.kill());
      gsap.killTweensOf(root.querySelectorAll("*"));
      gsap.ticker.lagSmoothing(500, 33);
    },
  };
}
