// ============================================================
// BerryBooked shared UI logic
// ============================================================

// ---------- Progress rings ----------
function drawRing(el) {
  const pct = Number(el.dataset.pct || 0);
  const color = el.dataset.color || "#ff682c";
  const r = 40, c = 2 * Math.PI * r;
  el.innerHTML = `
    <svg width="96" height="96" viewBox="0 0 96 96" aria-hidden="true">
      <circle class="track" cx="48" cy="48" r="${r}"></circle>
      <circle class="bar" cx="48" cy="48" r="${r}"
        stroke="${color}"
        stroke-dasharray="${c}"
        stroke-dashoffset="${c}"></circle>
    </svg>
    <span class="val">${pct}%</span>`;
  requestAnimationFrame(() => {
    setTimeout(() => {
      el.querySelector(".bar").style.strokeDashoffset = c * (1 - pct / 100);
    }, 120);
  });

  // Hover interactivity: reveal the underlying detail in a tooltip.
  const detail = el.dataset.detail;
  const card = el.closest(".ring-card");
  if (detail && card) {
    card.classList.add("has-hover");
    const tip = document.createElement("div");
    tip.className = "ring-tip";
    tip.textContent = detail;
    card.appendChild(tip);
  }
}

// ---------- Interactive line chart ----------
// Hover anywhere across the plot to get a guide line, highlighted
// points, and a tooltip with that day's values. Ember = bookings,
// Brass = leads (DESIGN.md accent pair).
function drawLineChart(container, data) {
  if (!container || !data || !data.length) return;
  const W = 900, H = 260, padL = 34, padR = 16, padT = 18, padB = 34;
  const innerW = W - padL - padR, innerH = H - padT - padB;
  const rawMax = Math.max(...data.flatMap(d => [d.bookings, d.leads]), 1);
  const maxV = Math.ceil(rawMax / 2) * 2;
  const x = i => padL + (data.length === 1 ? innerW / 2 : (innerW * i) / (data.length - 1));
  const y = v => padT + innerH - (innerH * v) / maxV;

  const linePath = key => data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(d[key]).toFixed(1)}`).join(" ");
  const areaPath = key => `${linePath(key)} L${x(data.length - 1).toFixed(1)} ${(padT + innerH).toFixed(1)} L${x(0).toFixed(1)} ${(padT + innerH).toFixed(1)} Z`;

  const grid = [0, maxV / 2, maxV].map(v => `
    <line class="grid" x1="${padL}" y1="${y(v).toFixed(1)}" x2="${W - padR}" y2="${y(v).toFixed(1)}"></line>
    <text class="ax" x="${padL - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${v}</text>`).join("");
  const xlabels = data.map((d, i) => `<text class="ax" x="${x(i).toFixed(1)}" y="${H - 12}" text-anchor="middle">${d.day}</text>`).join("");
  const dots = key => data.map((d, i) => `<circle class="dot dot-${key}" data-i="${i}" cx="${x(i).toFixed(1)}" cy="${y(d[key]).toFixed(1)}" r="4"></circle>`).join("");

  container.innerHTML = `
    <svg class="linechart" viewBox="0 0 ${W} ${H}" role="img"
         aria-label="Bookings and leads over the last 7 days">
      ${grid}
      <path class="area area-leads" d="${areaPath("leads")}"></path>
      <path class="area area-bookings" d="${areaPath("bookings")}"></path>
      <path class="line line-leads" d="${linePath("leads")}"></path>
      <path class="line line-bookings" d="${linePath("bookings")}"></path>
      <line class="guide" x1="0" y1="${padT}" x2="0" y2="${padT + innerH}" style="opacity:0"></line>
      ${dots("leads")}
      ${dots("bookings")}
      ${xlabels}
      <rect class="hit" x="${padL}" y="${padT}" width="${innerW}" height="${innerH}" fill="transparent"></rect>
    </svg>
    <div class="viz-tooltip"></div>`;

  const svg = container.querySelector("svg");
  const tip = container.querySelector(".viz-tooltip");
  const guide = container.querySelector(".guide");
  const allDots = [...container.querySelectorAll(".dot")];

  function show(clientX) {
    const rect = svg.getBoundingClientRect();
    const vbX = ((clientX - rect.left) / rect.width) * W;
    let i = Math.round(((vbX - padL) / innerW) * (data.length - 1));
    i = Math.max(0, Math.min(data.length - 1, i));
    const gx = x(i);

    guide.setAttribute("x1", gx); guide.setAttribute("x2", gx);
    guide.style.opacity = 1;
    allDots.forEach(dt => dt.classList.toggle("active", Number(dt.dataset.i) === i));

    const d = data[i];
    tip.innerHTML =
      `<div class="tt-day">${d.day}</div>` +
      `<div class="tt-row"><span class="tt-key ember"></span>Bookings <b>${d.bookings}</b></div>` +
      `<div class="tt-row"><span class="tt-key brass"></span>Leads <b>${d.leads}</b></div>`;
    tip.style.opacity = 1;

    const contRect = container.getBoundingClientRect();
    const px = (rect.left - contRect.left) + (gx / W) * rect.width;
    const tw = tip.offsetWidth;
    const left = Math.max(4, Math.min(container.clientWidth - tw - 4, px - tw / 2));
    tip.style.left = left + "px";
  }

  function hide() {
    tip.style.opacity = 0;
    guide.style.opacity = 0;
    allDots.forEach(dt => dt.classList.remove("active"));
  }

  svg.addEventListener("mousemove", e => show(e.clientX));
  svg.addEventListener("mouseleave", hide);
  svg.addEventListener("touchmove", e => { if (e.touches[0]) show(e.touches[0].clientX); }, { passive: true });
  svg.addEventListener("touchend", hide);
}

// ---------- Toast ----------
function toast(msg) {
  let t = document.querySelector(".toast");
  if (!t) {
    t = document.createElement("div");
    t.className = "toast";
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove("show"), 2600);
}

// ---------- Helpers ----------
function el(html) {
  const d = document.createElement("div");
  d.innerHTML = html.trim();
  return d.firstElementChild;
}

function chipFor(stage) {
  const map = {
    Booked: "green", "Follow-up": "yellow", New: "teal",
    Lost: "pink", Reminder: "plum",
    confirmed: "green", new: "teal", pending: "yellow", "reminder-sent": "plum",
  };
  return map[stage] || "plum";
}

function statusLabel(s) {
  const map = { confirmed: "Confirmed", new: "New patient", pending: "Awaiting reply", "reminder-sent": "Reminder sent" };
  return map[s] || s;
}

// ---------- Boot shared bits ----------
document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll(".ring[data-pct]").forEach(drawRing);

  const weekChart = document.getElementById("weekChart");
  if (weekChart && typeof WEEK !== "undefined") drawLineChart(weekChart, WEEK);

  const bell = document.querySelector(".bell");
  if (bell) bell.addEventListener("click", () =>
    toast("3 new leads captured overnight — all replied to ✅"));
});
