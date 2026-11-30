(function () {
  const B = window.BHL, api = B.api, cfg = B.cfg;
  const $ = (id) => document.getElementById(id);
  const LOCAL_TZ = cfg.LOCAL_TZ || "Asia/Manila";
  let roster = null, me = null, pin = "", entry = "", pinMode = "enter", firstPin = "", data = null, armedOut = false, idleT;

  const tz = () => roster?.settings?.timezone || "Europe/London";
  const show = (v) => { for (const id of ["vPick", "vPin", "vToday"]) $(id).hidden = id !== v; document.querySelector("main").classList.toggle("wide", v === "vPick"); document.querySelector("main").classList.toggle("two", v === "vToday"); window.scrollTo(0, 0); };

  // ---------- clocks ----------
  function tick() {
    const now = new Date();
    $("ukClock").textContent = B.clockIn(now, tz());
    $("ukLabel").textContent = B.tzShort(tz(), now) === "BST" || B.tzShort(tz(), now) === "GMT" ? "UK" : B.tzShort(tz(), now);
    $("phClock").textContent = B.clockIn(now, LOCAL_TZ);
    $("phLabel").textContent = cfg.LOCAL_LABEL || "Local";
  }

  // ---------- roster / pick ----------
  /** [css class, label]. kind = the day's type (leave days read "VL (OT Working)"); defaults to the record's own day_kind. */
  function statusOf(t, kind = t?.day_kind) {
    const L = (k, label) => [B.dayStatusClass(kind, k), B.dayStatusLabel(kind, label)];
    if (t?.ot_open) return kind && B.isOffDay(kind) ? L("in", "Working") : ["in", "Out-of-hours OT"];
    if (kind === "otbank" && !t?.time_in) return ["out", "OT Bank Day"];
    if (!t || !t.time_in) return ["absent", "Not in yet"];
    if (t.time_out) return L("out", "Clocked out");
    if (t.lunch_out && !t.lunch_in) return L("lunch", "On lunch");
    return L("in", "Working");
  }
  /** The day type of someone's record today, from their recent days (the roster's "today" doesn't carry it). */
  const kindToday = (s) => s.recent?.find((r) => r.work_date === roster?.today)?.day_kind;
  async function loadRoster() {
    try { roster = await api.roster(); }
    catch (e) { B.toast("Can't reach the server. Check your connection.", "err"); return; }
    tick();
    $("pickDate").textContent = B.prettyDate(roster.today, { weekday: "long", day: "numeric", month: "long" });
    $("people").innerHTML = roster.staff.map((s) => {
      const dk = kindToday(s), [k, label] = statusOf(s.today, dk);
      const g = B.stats(s.recent, s, roster.settings, roster.today);
      const plan = !s.today?.time_in ? todayPlan(s) : null, off = plan && plan.kind !== "shift";
      return `<button class="person" data-id="${B.esc(s.id)}" style="--card-tint:${B.colorOf(s)}">
        <span class="top">${B.avatarHtml(s, 46)}<span><span class="nm">${B.esc(s.display_name)}</span>${streakChip(g.streak)}</span></span>
        <span class="tagline">${B.esc(s.tagline || "")}</span>
        ${off ? liveStatus(s, plan) : `<span class="pill ${k}">${label}</span>`}
        <span class="sub">${off || (s.today?.time_in && B.isOffDay(dk)) ? "&nbsp;" : plan ? `${B.clockStr(plan.start)}–${B.clockStr(plan.end)}` : `${B.clockStr(s.today?.sched_start || s.sched_start)}–${B.clockStr(s.today?.sched_end || s.sched_end)}`}</span>
      </button>`;
    }).join("") || `<p class="muted">No staff yet. An admin can add people from the admin page.</p>`;
    renderTeam();
    if (wkData && wkRange === "day" && wkAt === roster.today && !$("vPick").hidden) loadWeek(wkAt);
  }
  function streakChip(n) {
    return n >= 2 ? `<span class="chip-streak" title="${n} on-time days in a row">${B.icon("flame", 13)}${n} on-time</span>` : "";
  }
  /** Team today: the hours someone works today, after any OT bank cover ("6:00 AM–12:00 PM · OT bank 3:00"). */
  function teamHours(s) {
    const t = s.today;
    if (t?.time_in) {
      if (B.isOffDay(t.day_kind)) return "";
      const cm = B.bankPlanned(t);
      return `${B.clockStr(t.sched_start)}–${B.clockStr(t.sched_end)}${cm ? ` <small>· OT bank ${B.fmtMins(cm)}</small>` : ""}`;
    }
    const plan = todayPlan(s);
    if (plan) {
      if (plan.kind === "otbank") return "OT Bank Day";
      if (plan.kind !== "shift") return "";
      const [a, b] = B.sched.workRange(plan);
      return `${B.clockStr(a)}–${B.clockStr(b)}${plan.cover ? ` <small>· OT bank ${B.fmtMins(plan.cover)}</small>` : ""}`;
    }
    return s.sched_start ? `${B.clockStr(s.sched_start)}–${B.clockStr(s.sched_end)}` : "";
  }
  function renderTeam() {
    if (!roster) return;
    $("team").innerHTML = roster.staff.map((s) => {
      const [k, label] = statusOf(s.today, kindToday(s));
      const t = s.today;
      const times = t?.time_in ? `in ${B.clockIn(new Date(t.time_in), tz())}${t.time_out ? " · out " + B.clockIn(new Date(t.time_out), tz()) : ""}` : "";
      const hrs = teamHours(s);
      return `<div class="tr">${B.avatarHtml(s, 30)}<span class="n">${B.esc(s.display_name)}</span><span class="pill ${k}">${label}</span>${hrs ? `<span class="hrs">${hrs}</span>` : ""}<span class="x">${times}</span></div>`;
    }).join("");
  }
  $("people").addEventListener("click", (e) => {
    const b = e.target.closest(".person"); if (!b) return;
    pick(roster.staff.find((s) => s.id === b.dataset.id));
  });

  // ---------- PIN ----------
  function pick(s) {
    me = s; entry = ""; firstPin = "";
    pinMode = s.has_pin ? "enter" : "create1";
    B.lsSet("bhl.me", s.id);
    renderPin(); show("vPin");
  }
  function renderPin(hint) {
    $("pinTitle").textContent = me.display_name;
    $("pinAv").innerHTML = B.avatarHtml(me, 64);
    $("pinEyebrow").textContent = pinMode === "enter" ? "Enter your PIN" : pinMode === "create1" ? "Create a 4-digit PIN" : "Type it again";
    $("pinHint").textContent = hint || (pinMode === "enter" ? "" : "You'll use this every time you clock in.");
    [...$("dots").children].forEach((d, i) => d.classList.toggle("on", i < entry.length));
  }
  $("pad").innerHTML = [1, 2, 3, 4, 5, 6, 7, 8, 9, "", 0, "⌫"].map((k) =>
    k === "" ? `<button class="blank" tabindex="-1" aria-hidden="true"></button>` :
    `<button data-k="${k}" aria-label="${k === "⌫" ? "Delete" : k}">${k}</button>`).join("");
  $("pad").addEventListener("click", (e) => { const b = e.target.closest("button[data-k]"); if (b) key(b.dataset.k); });
  document.addEventListener("keydown", (e) => {
    if ($("vPin").hidden) return;
    if (/^\d$/.test(e.key)) key(e.key); else if (e.key === "Backspace") key("⌫");
  });
  function fail(msg) {
    entry = ""; renderPin(msg);
    $("dots").classList.remove("shake"); void $("dots").offsetWidth; $("dots").classList.add("shake");
  }
  async function key(k) {
    if (k === "⌫") { entry = entry.slice(0, -1); return renderPin(); }
    if (entry.length >= 4) return;
    entry += k; renderPin();
    if (entry.length < 4) return;
    const typed = entry;
    if (pinMode === "create1") { firstPin = typed; pinMode = "create2"; entry = ""; return renderPin(); }
    if (pinMode === "create2") {
      if (typed !== firstPin) { pinMode = "create1"; return fail("Those didn't match. Start again."); }
      const r = await api.setPin(me.id, null, typed).catch((e) => ({ ok: false, error: e.message }));
      if (!r.ok) { pinMode = me.has_pin ? "enter" : "create1"; return fail(r.error); }
      me.has_pin = true; B.toast("PIN saved");
    }
    const r = await api.punch(me.id, typed, "check").catch((e) => ({ ok: false, error: e.message }));
    if (!r.ok) return fail(r.error);
    pin = typed; data = r; $("waHint").hidden = true; $("waNotify").classList.remove("nudge");
    renderToday(); show("vToday"); bumpIdle();
    msIdx = 0; msEditing = false; msReqs = []; loadMySched(true);
  }
  $("pinBack").onclick = () => { B.lsSet("bhl.me", null); me = null; show("vPick"); };

  // ---------- today ----------
  const todayRow = () => data.rows.find((r) => r.work_date === B.dateIn(new Date(data.now), tz())) || null;
  // After-hours OT (call-outs): only for people an admin turned it on for
  const canOt = () => !!data.staff.ot_carry_from;
  const openOt = () => (data.ot_sessions || []).find((o) => !o.ended_at) || null;
  const otOf = (date) => (data.ot_sessions || []).filter((o) => o.work_date === date);
  function renderToday() {
    const row = todayRow(), st = data.staff, set = data.settings;
    const today = B.dateIn(new Date(), set.timezone);
    $("tDate").textContent = B.prettyDate(today, { weekday: "long", day: "numeric", month: "long" });
    $("tName").textContent = `Hi, ${st.display_name}`;
    $("meAv").innerHTML = B.avatarHtml(st, 58);
    $("tTag").textContent = st.tagline || "";
    renderSeason();
    const plan = row?.time_in ? null : todayPlan(st), offDay = !!plan && plan.kind !== "shift";
    let [k, label] = statusOf(row ? { ...row, ot_open: !!openOt() } : openOt() ? { ot_open: true } : null);
    if (offDay && !row?.time_in && !openOt()) { k = "out"; label = B.sched.KINDS[plan.kind]?.label || "Day off"; }   // rest day / leave, not "Not in yet"
    $("tStatus").className = "pill " + k; $("tStatus").textContent = label;
    const ss = row?.sched_start || (plan?.kind === "shift" ? plan.start + ":00" : st.sched_start), se = row?.sched_end || (plan?.kind === "shift" ? plan.end + ":00" : st.sched_end);
    // today's day type: from the day's record once clocked in, else the weekly schedule. On a rest or leave day nothing is expected and all work is OT.
    const kindNow = row?.day_kind || todayPlan(st)?.kind, leaveNow = B.isOffDay(kindNow);
    // Planned hours stay as scheduled; the part covered by the OT bank is shown underneath (faded on the schedule graph)
    const ps = row?.plan_start || (plan?.kind === "shift" ? plan.start + ":00" : ss), pe = row?.plan_end || (plan?.kind === "shift" ? plan.end + ":00" : se);
    const covNow = coverNow(row, plan), covR = B.sched.coverRange({ start: ps, end: pe, cover: covNow.mins, side: covNow.side });
    if (plan && plan.kind !== "shift") $("tSched").textContent = `${B.sched.KINDS[plan.kind].label} today`;
    else if (leaveNow) $("tSched").textContent = `${B.sched.KINDS[kindNow].label} · all work today is OT`;
    else {
      // "Today's Schedule: 6:00 AM – 3:00 PM UK", plus "Adjusted Schedule: 6:00 AM – 12:00 PM UK" when the OT bank covers part of it
      const adj = covR ? B.sched.workRange({ start: ps, end: pe, cover: covNow.mins, side: covNow.side }) : null;
      $("tSched").innerHTML = `<span class="sl"><span class="lbl">Today's Schedule:</span> ${B.clockStr(ps)} – ${B.clockStr(pe)} UK</span>`
        + (adj ? `<span class="sl adj"><span class="lbl">Adjusted Schedule:</span> ${B.clockStr(adj[0])} – ${B.clockStr(adj[1])} UK</span>`
          : "");
    }
    // Right of the schedule: "Covered by OT Bank · 12:00 PM - 3:00 PM · (3:00 Hours)"
    const cv = $("tCov"), showCov = !!covR && !(plan && plan.kind !== "shift") && !leaveNow;
    cv.hidden = !showCov;
    if (showCov) cv.innerHTML = `<b>Covered by OT Bank</b><span>${B.clockStr(covR[0])} - ${B.clockStr(covR[1])}</span><small>(${B.fmtMins(covNow.mins)} Hours)</small>`;
    $("schedEdit").hidden = !!row?.time_in;
    if (!row?.time_in) { $("sStart").value ||= ss.slice(0, 5); $("sEnd").value ||= se.slice(0, 5); }
    if (document.activeElement !== $("tNote")) $("tNote").value = row?.note || "";

    const c = row ? B.calcDays(data.rows, st, set).get(row.work_date) : null;
    renderOt(row, c, ss, se, today, offDay || leaveNow, ps, pe, covNow);
    const flags = [];
    if (c?.late) flags.push(`<span class="flag late">Late ${B.fmtMins(c.late)}</span>`);
    if (c?.complete && c.ot) flags.push(`<span class="flag ot">OT +${B.fmtMins(c.ot)}</span>`);
    if (c?.complete && c.short) flags.push(`<span class="flag short">Short ${B.fmtMins(c.short)}</span>`);
    if (c?.noLunch) flags.push(`<span class="flag short">No lunch logged</span>`);
    $("tFlags").innerHTML = flags.join("");

    // actions
    const main = $("actMain"), alt = $("actAlt"), ot = openOt();
    renderOtCard(row, ot);
    main.hidden = false; main.disabled = false; main.className = "btn primary big"; alt.innerHTML = ""; armedOut = false;
    if (!row?.time_in) {
      main.textContent = "Clock in"; main.dataset.a = "in";
      if (ot) { main.disabled = true; main.textContent = "Clock in (end your OT first)"; }
    }
    else if (row.time_out) {
      main.hidden = true;
      alt.innerHTML = `<p style="margin:0">You clocked out at <b class="mono">${B.clockIn(new Date(row.time_out), set.timezone)}</b>.${canOt() ? "" : " See you tomorrow."}</p>`;
    }
    else if (row.lunch_out && !row.lunch_in) { main.textContent = "End lunch"; main.dataset.a = "lunch_end"; main.classList.add("lunch"); }
    else if (!row.lunch_out) {
      main.textContent = "Start lunch"; main.dataset.a = "lunch_start"; main.classList.add("lunch");
      alt.innerHTML = `<button class="btn" data-a="out">Clock out</button><button class="btn ghost" data-a="note">Save note</button>`;
    } else {
      main.textContent = "Clock out"; main.dataset.a = "out"; main.classList.add("out");
      alt.innerHTML = `<button class="btn ghost" data-a="note">Save note</button>`;
    }

    // timeline
    const tl = [["Time in", row?.time_in], ["Lunch out", row?.lunch_out], ["Lunch in", row?.lunch_in], ["Time out", row?.time_out]];
    $("timeline").innerHTML = tl.map(([k, v]) => `<div><span class="k">${k}</span>
      <span class="v ${v ? "" : "empty"}">${v ? B.clockIn(new Date(v), set.timezone) : "--:--"}</span>
      <span class="l">${v ? B.clockIn(new Date(v), LOCAL_TZ) + " " + (cfg.LOCAL_LABEL || "") : "&nbsp;"}</span></div>`).join("");

    // month
    const month = today.slice(0, 7);
    const sum = B.summarise(data.rows, st, set, today, { from: month + "-01" });
    $("mLabel").textContent = B.prettyDate(month + "-01", { month: "long", year: "numeric" });
    $("mDays").textContent = sum.days;
    $("mHours").textContent = B.fmtMins(sum.worked);
    const otNow = B.otToday(data.rows, st, set, today);
    const tr = todayRow();
    renderBank(otNow, today, tr && tr.time_in && !tr.time_out ? Math.min(B.bankPlanned(tr), otNow.mins) : 0);
    renderReminders();
    $("mBank").textContent = B.fmtMins(otNow.mins);
    $("mBank").style.color = otNow.mins > 0 ? "var(--accent)" : "";
    $("mBankLbl").textContent = otNow.carry ? "OT in your bank" : "OT to use today";
    $("mBlock").textContent = set.ot_block_mins;
    $("mOtRule").hidden = otNow.carry; $("mOtCarry").hidden = !otNow.carry;
    renderWa();
    renderTeam();
  }

  // ---------- OT bank card (people with Out-of-hours OT): the bank, the daily limit and the next cut-off ----------
  /** OT bank cut-off: the last day of the month (pay itself is still bi-monthly). */
  function nextCutoff(today) {
    const [y, m] = today.split("-").map(Number);
    return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  }
  function renderBank(o, today, setAside = 0) {
    const card = $("bankCard");
    card.hidden = !o.carry;
    if (card.hidden) return;
    const cut = nextCutoff(today), left = Math.round((Date.parse(cut) - Date.parse(today)) / 864e5);
    // OT bank set to cover today (at clock-in or with "Bank covers up to"): only the real short time comes out, at clock-out
    $("bankMins").textContent = B.fmtMins(o.mins);
    $("bankCut").textContent = B.prettyDate(cut, { weekday: "short", day: "numeric", month: "short" });
    $("bankLeft").textContent = left === 0 ? "Cut-off is today" : left === 1 ? "1 day left" : `${left} days left`;
    $("bankLeft").className = left <= 3 ? "soon" : "muted";
    const max = data.settings.ot_daily_use_mins ?? 480;
    $("bankNote").textContent = setAside ? `${B.fmtMins(setAside)} is set to cover today. Only what you're actually short comes out, to the minute, when you clock out. The rest stays.`
      : !o.mins ? "No OT in your bank yet. Out-of-hours and extra time you work is added here."
      : `Try to use it before the cut-off: start later or leave earlier, up to ${B.fmtMins(max)} a day (pick it when you clock in).`;
  }

  // ---------- shift reminders (push notifications on this phone) ----------
  const canPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent), installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  let swReg = null;
  if (canPush) navigator.serviceWorker.register("sw.js").then((r) => { swReg = r; if (data) renderReminders(); }).catch(() => {});
  const b64 = (s) => { const p = "=".repeat((4 - (s.length % 4)) % 4), raw = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from([...raw].map((c) => c.charCodeAt(0))); };
  async function renderReminders() {
    const card = $("remCard"), key = roster?.settings?.push_public_key;
    card.hidden = !key;   // an admin hasn't set reminders up yet
    if (card.hidden) return;
    const state = $("remState"), btns = $("remBtns"), text = $("remText");
    const set = (pill, label, html, note) => { state.className = "pill " + pill; state.textContent = label; btns.innerHTML = html; if (note) text.textContent = note; };
    text.textContent = "Get a notification on this phone before your shift starts, a lunch break nudge, and before your shift ends.";
    if (isIos && !installed) return set("absent", "Off", "", "On iPhone, reminders work from the home-screen app: tap Share → Add to Home Screen, open the app from there, then turn reminders on.");
    if (!canPush) return set("absent", "Off", "", "This browser can't show reminders. Try Chrome on Android, or the home-screen app on iPhone.");
    if (Notification.permission === "denied") return set("late", "Blocked", "", "Notifications are blocked for this app. Allow them in your phone's settings, then come back.");
    const sub = swReg && (await swReg.pushManager.getSubscription());
    const mine = sub && B.lsGet("bhl.push.staff") === me.id;
    if (mine) set("in", "On", `<button class="btn" data-rem="test">Show a test</button><button class="btn ghost" data-rem="off">Turn off</button>`);
    else set("absent", "Off", `<button class="btn primary" data-rem="on">Turn on reminders</button>`);
  }
  $("remBtns").addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-rem]"); if (!b) return;
    b.disabled = true;
    try {
      const reg = swReg || (await navigator.serviceWorker.ready);
      if (b.dataset.rem === "on") {
        if ((await Notification.requestPermission()) !== "granted") { B.toast("Notifications weren't allowed.", "err"); return renderReminders(); }
        let sub = await reg.pushManager.getSubscription();
        if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(roster.settings.push_public_key) });
        const r = await api.savePush(me.id, pin, sub.toJSON(), navigator.userAgent);
        if (!r.ok) throw new Error(r.error);
        B.lsSet("bhl.push.staff", me.id); B.toast("Reminders are on for this phone");
      } else if (b.dataset.rem === "off") {
        const sub = await reg.pushManager.getSubscription();
        if (sub) { await api.removePush(me.id, pin, sub.endpoint).catch(() => {}); await sub.unsubscribe(); }
        B.lsSet("bhl.push.staff", null); B.toast("Reminders are off for this phone");
      } else {
        await reg.showNotification("Test reminder", { body: "This is how your shift reminders will look.", icon: "assets/icon-192.png", tag: "bhl-test", actions: [{ action: "ok", title: "OK" }] });
      }
    } catch (err) { B.toast(err.message || "Couldn't change reminders on this phone.", "err"); }
    finally { b.disabled = false; renderReminders(); }
  });

  // ---------- out-of-hours OT card (pre-shift and post-shift, live Start/End) ----------
  function renderOtCard(row, ot) {
    const box = $("otCard"), set = data.settings;
    box.hidden = !canOt();
    if (box.hidden) return;
    const uk = (v) => B.clockIn(new Date(v), set.timezone), ph = (v) => B.clockIn(new Date(v), LOCAL_TZ);
    const tp = todayPlan(data.staff), dayKind = row?.day_kind || tp?.kind || "shift";
    const hol = dayKind === "holiday" && !row?.time_in, rest = B.isOffDay(dayKind) || hol;   // a holiday works like a rest day: every OT minute counts
    const kindOf = (o) => (rest ? (hol ? "Holiday" : dayKind === "rest" ? "Rest-day" : "Leave-day") : row?.time_in && new Date(o.started_at) >= new Date(row.time_in) ? "Post-shift" : "Pre-shift");
    const sessions = row ? otOf(row.work_date) : [];
    const list = sessions.filter((o) => o.ended_at).map((o) => `<div class="ot-s"><span>${kindOf(o)}</span>
      <span class="mono">${uk(o.started_at)}–${uk(o.ended_at)} UK</span><span class="mono muted">${ph(o.started_at)}–${ph(o.ended_at)} ${B.esc(cfg.LOCAL_LABEL || "")}</span>
      <span class="muted">${B.esc(o.note)}</span></div>`).join("");
    const total = row?.after_mins ? `<p class="muted" style="margin:0;font-size:12.5px">Total out-of-hours today: <b>${B.fmtMins(row.after_mins)}</b>. It's added to your day, then counted in ${set.ot_block_mins}-minute OT blocks.</p>` : "";
    let body;
    if (ot) {
      body = `<div class="ot-live"><b>${kindOf(ot)} OT running</b>
        <span>since <b class="mono">${uk(ot.started_at)} UK</b> · ${ph(ot.started_at)} ${B.esc(cfg.LOCAL_LABEL || "")}</span>
        <span class="muted">${B.esc(ot.note)}</span></div>
        <button class="btn primary big out" data-a="ot_end">End OT</button>
        <p class="muted" style="margin:0;font-size:12.5px">Forget to tap it? It stops by itself after 4 hours and an admin checks the time.</p>`;
    } else {
      const onShift = !!row?.time_in && !row.time_out, off = !rest && dayKind !== "shift" && !row?.time_in;
      const pre = !rest && !off && !row?.time_in, post = !!row?.time_out, restOk = rest && !onShift, can = pre || post || restOk;
      const hint = off ? "You're off today (leave or a holiday). If you're called in, ask an admin to add the OT."
        : onShift ? (rest ? "You're clocked in. Rest-day OT opens again after you clock out." : "You're on your shift. Post-shift OT opens after you clock out.")
        : hol ? "Holiday: every minute counts as OT. Start and end OT for each call."
        : rest ? "Rest day: every minute counts as OT. Start and end OT for each call." : "";
      const btns = rest ? `<button class="btn ${restOk ? "primary" : ""}" data-a="ot_start" ${restOk ? "" : "disabled"} style="grid-column:1/-1">Start ${hol ? "holiday" : "rest-day"} OT</button>`
        : `<button class="btn ${pre ? "primary" : ""}" data-a="ot_start" ${pre ? "" : "disabled"}>Start pre-shift OT</button>
        <button class="btn ${post ? "primary" : ""}" data-a="ot_start" ${post ? "" : "disabled"}>Start post-shift OT</button>`;
      body = `<label class="f">Who asked and what for<input type="text" id="otNote" maxlength="300" placeholder="e.g. James: fix checkout email" ${can ? "" : "disabled"}></label>
        <div class="ot-btns">${btns}</div>
        ${hint ? `<p class="muted" style="margin:0;font-size:12.5px">${hint}</p>` : ""}`;
    }
    $("otCardBody").innerHTML = body + (list ? `<div class="ot-list">${list}</div>` : "") + total;
  }
  $("otCard").addEventListener("click", (e) => { const b = e.target.closest("button[data-a]"); if (b && !b.disabled) act(b.dataset.a, b); });

  async function act(a, btn) {
    const row = todayRow();
    if (a === "out" && !armedOut) {
      const end = B.zonedToDate(row.work_date, row.sched_end, data.settings.timezone);
      if (new Date() < end) {
        armedOut = true; btn.textContent = `Before ${B.clockStr(row.sched_end)}: tap again to clock out`; return;
      }
    }
    const extra = { note: $("tNote").value };
    if (a === "ot_start") {
      extra.note = $("otNote").value.trim();
      if (!extra.note) { $("otNote").focus(); return B.toast("Add a short note first: who asked and what it's for.", "err"); }
    }
    if (a === "ot_end") extra.note = null;
    if (a === "in" && $("schedEdit").open) { extra.sched_start = $("sStart").value; extra.sched_end = $("sEnd").value; }
    if (a === "in" && covDirty) {
      // OT bank cover picked but not saved yet: save it now, so clock-in uses it
      btn.disabled = true;
      const rc = await api.setOtCover(me.id, pin, cov.mins, cov.side).catch((e) => ({ ok: false, error: e.message }));
      btn.disabled = false;
      if (!rc.ok) return B.toast(rc.error, "err");
      covDirty = false;
    }
    if (a === "in" && otPlan && otPick !== "no") {
      // Use yesterday's OT: shift today's times and note it (expected hours stay the same, the OT covers the gap)
      const adj = otAdjusted();
      extra.sched_start = adj.s; extra.sched_end = adj.e;
      const tag = otPlan.carry ? `Offset: ${B.fmtMins(otPlan.mins)} OT from my bank` : `Offset: ${B.fmtMins(otPlan.mins)} OT from ${B.prettyDate(otPlan.from, { weekday: "short", day: "numeric", month: "short" })}`;
      extra.note = extra.note ? `${tag}. ${extra.note}` : tag;
    }
    btn.disabled = true;
    const r = await api.punch(me.id, pin, a, extra).catch((e) => ({ ok: false, error: e.message }));
    btn.disabled = false;
    if (!r.ok) { B.toast(r.error, "err"); if (/PIN/.test(r.error)) { pin = ""; pick(me); } return; }
    const before = game();
    data = r;
    const after = game();
    const words = { in: "Clocked in", lunch_start: "Enjoy your lunch", lunch_end: "Welcome back", out: "Clocked out", note: "Note saved", ot_start: "OT started", ot_end: "OT ended" };
    const gained = after.xp - before.xp;
    const newBadges = after.badges.filter((b, i) => b.earned && !before.badges[i].earned);
    let msg = `${words[a]} · ${B.clockIn(new Date(r.now), r.settings.timezone)} UK`;
    if (gained > 0) msg += ` · +${gained} XP`;
    if (a === "in" && after.streak >= 2) msg += ` · ${after.streak}-day streak`;
    if (newBadges.length) msg = `Badge unlocked: ${newBadges.map((b) => b.name).join(", ")}! ` + (gained > 0 ? `+${gained} XP` : "");
    B.toast(msg);
    fresh = new Set(newBadges.map((b) => b.key));
    const onTimeIn = a === "in" && !B.calcDays(data.rows, data.staff, data.settings).get(todayRow().work_date).late;
    if (a === "ot_end") {
      const o = r.ot_sessions?.filter((x) => x.ended_at).pop();
      if (o?.auto_stopped) B.toast("It ran over 4 hours, so it was stopped at 4:00. An admin can fix the time.", "err");
      else if (!todayRow()?.time_in && !B.isOffDay(todayRow()?.day_kind)) B.toast("OT ended. Clock in when your shift starts.");
    }
    if (newBadges.length || onTimeIn || after.level.n > before.level.n) B.confetti();
    renderToday(); loadRoster(); bumpIdle();
    // Only the start and end of the shift go to the group (not lunch)
    if (a === "in" || a === "out" || a === "ot_start" || a === "ot_end") {
      $("waHintTitle").textContent = { in: "Tell the group you're in", out: "Tell the group you've clocked out",
        ot_start: "Tell the group you're on OT", ot_end: "Tell the group you've finished OT" }[a];
      $("waHint").hidden = false;
      const w = $("waNotify"); w.classList.remove("nudge"); void w.offsetWidth; w.classList.add("nudge");
      w.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }
  $("actMain").onclick = (e) => act(e.currentTarget.dataset.a, e.currentTarget);
  $("actAlt").addEventListener("click", (e) => { const b = e.target.closest("button[data-a]"); if (b) act(b.dataset.a, b); });


  // ---------- use yesterday's OT ----------
  let otPick = "no", otPlan = null, otAmt = null;   // otPlan = { mins, from, ss, se } while not clocked in; otAmt = chosen amount (carry-over bank)
  const addM = (hhmm, m) => { const [h, mm] = hhmm.slice(0, 5).split(":").map(Number); let t = h * 60 + mm + m; t = Math.max(0, Math.min(1439, t)); return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };
  function otAdjusted() {
    const p = otPlan; if (!p) return null;
    return otPick === "late" ? { s: addM(p.ss, p.mins), e: p.se.slice(0, 5) } : otPick === "early" ? { s: p.ss.slice(0, 5), e: addM(p.se, -p.mins) } : { s: p.ss.slice(0, 5), e: p.se.slice(0, 5) };
  }
  // ---------- OT bank cover (carry-over bank): part of today's shift paid from the bank, start later or leave earlier ----------
  let cov = { mins: 0, side: "start" }, covDirty = false;
  /** Today's saved cover: from today's record once clocked in, else from the schedule. */
  function coverNow(row, plan) {
    if (row?.time_in && row.plan_start && row.plan_end) {
      const m = B.bankPlanned(row), early = String(row.sched_end).slice(0, 5) < String(row.plan_end).slice(0, 5);
      return { mins: m, side: early ? "end" : "start" };
    }
    return plan?.kind === "shift" ? { mins: plan.cover || 0, side: plan.side || "start" } : { mins: 0, side: "start" };
  }
  function renderCover(row, c, today, ps, pe, saved) {
    const box = $("otBox"), o = B.otToday(data.rows, data.staff, data.settings, today);
    if (!covDirty) cov = { ...saved };
    const bank = o.mins || 0;
    if (!bank && !saved.mins) { box.hidden = true; return; }
    const block = Math.max(1, data.settings.ot_block_mins || 30), span = B.usualSpan({ sched_start: ps, sched_end: pe }, today);
    const max = Math.max(saved.mins, Math.floor(Math.min(B.dailyUse(data.settings), bank, span - block) / block) * block);
    const steps = []; for (let m = block; m <= max; m += block) steps.push(m);
    if (cov.mins && !steps.includes(cov.mins)) steps.push(cov.mins);
    box.hidden = false; box.classList.remove("info");
    $("otTitle").textContent = c?.complete ? (c.otUsed ? `Used ${B.fmtMins(c.otUsed)} from your OT bank today.` : "Your OT bank wasn't needed today.")
      : `You have ${B.fmtMins(bank)} in your OT bank.`;
    $("otSub").textContent = c?.complete ? `Your bank is now ${B.fmtMins(c.bankAfter ?? bank)}.`
      : "Use some of it today: start later or leave earlier, up to " + B.fmtMins(Math.min(B.dailyUse(data.settings), bank)) + ". Only what you're actually short comes out when you clock out.";
    for (const b of $("otPick").children) b.setAttribute("aria-pressed", String(b.dataset.o === (!cov.mins ? "no" : cov.side === "end" ? "early" : "late")));
    $("otAmtRow").hidden = !cov.mins || steps.length < 1;
    $("otAmt").innerHTML = steps.sort((x, y) => x - y).map((m) => `<option value="${m}" ${m === cov.mins ? "selected" : ""}>${B.fmtMins(m)}</option>`).join("");
    $("otSave").hidden = !covDirty;
    $("otPreview").textContent = covDirty ? (row?.time_in ? "Not saved yet: tap Save." : "Not saved yet: tap Save, or it's saved when you clock in.") : "";
    $("otPreview").hidden = !covDirty;
  }
  $("otSave").addEventListener("click", async (e) => {
    const btn = e.currentTarget; btn.disabled = true;
    const r = await api.setOtCover(me.id, pin, cov.mins, cov.side).catch((err) => ({ ok: false, error: err.message }));
    btn.disabled = false;
    if (!r.ok) { B.toast(r.error, "err"); if (/PIN/.test(r.error)) { pin = ""; pick(me); } return; }
    covDirty = false; data = r;
    await loadWeek(null);   // refreshes today's schedule (and the graph) with the new cover
    renderToday(); if (!$("msBody").hidden) loadMySched(false);
    B.toast(cov.mins ? `${B.fmtMins(cov.mins)} from your OT bank today (${cov.side === "end" ? "leave earlier" : "start later"})` : "OT bank cover removed for today");
  });

  function renderOt(row, c, ss, se, today, offDay, ps, pe, covSaved) {
    const box = $("otBox"), when = (d) => B.prettyDate(d, { weekday: "short", day: "numeric", month: "short" });
    otPlan = null;
    if (offDay) { box.hidden = true; otPick = "no"; return; }   // a day off (rest or leave): no bank to use, nothing is short
    $("otSave").hidden = true;
    if (data.staff.ot_carry_from && today >= data.staff.ot_carry_from) { otPick = "no"; return renderCover(row, c, today, ps, pe, covSaved); }
    if (!row?.time_in) {
      const o = B.otToday(data.rows, data.staff, data.settings, today);
      if (!o.mins || !ss || offDay) { box.hidden = true; otPick = "no"; return; }   // nothing to cover on a day off
      // Carry-over bank: choose how much to use (the rest stays banked). Otherwise it's all of it, today only.
      // Carry-over bank: choose how much to use, up to the daily max (pre-selected); the rest stays banked
      const block = Math.max(1, data.settings.ot_block_mins || 30), steps = [], max = o.carry ? o.use : o.mins;
      if (o.carry) { for (let m = block; m < max; m += block) steps.push(m); steps.push(max); }
      if (!o.carry || !steps.includes(otAmt)) otAmt = max;
      otPlan = { mins: otAmt, from: o.from, ss, se, carry: o.carry };
      box.hidden = false; box.classList.remove("info");
      $("otTitle").textContent = o.carry ? `You have ${B.fmtMins(o.mins)} OT in your bank.` : `You have ${B.fmtMins(o.mins)} OT from ${when(o.from)}.`;
      $("otSub").textContent = o.carry ? (max < o.mins ? `Up to ${B.fmtMins(max)} can be used today; the rest stays in your bank.` : "Use some today? Whatever you don't use stays in your bank.")
        : "Use it today? It expires at the end of today.";
      $("otAmtRow").hidden = !o.carry || steps.length < 2;
      $("otAmt").innerHTML = steps.map((m) => `<option value="${m}" ${m === otAmt ? "selected" : ""}>${B.fmtMins(m)}</option>`).join("");
      for (const b of $("otPick").children) b.setAttribute("aria-pressed", b.dataset.o === otPick);
      const adj = otAdjusted();
      $("otPreview").hidden = false; $("otPreview").textContent = otPick === "no" ? `Today: ${B.clockStr(ss)} – ${B.clockStr(se)} UK` : `Today: ${B.clockStr(adj.s)} – ${B.clockStr(adj.e)} UK (was ${B.clockStr(ss)} – ${B.clockStr(se)})`;
      return;
    }
    otPick = "no"; $("otAmtRow").hidden = true;
    if (!c || !c.otAvail) { box.hidden = true; return; }
    box.hidden = false; box.classList.add("info");
    const from = c.otFrom ? ` from ${when(c.otFrom)}` : "";
    if (c.carry) {
      const left = c.complete ? c.otAvail - c.otUsed : c.otAvail;
      $("otTitle").textContent = c.complete ? (c.otUsed ? `Used ${B.fmtMins(c.otUsed)} OT from your bank today.` : "Your OT bank wasn't needed today.")
        : `Your ${B.fmtMins(c.otAvail)} OT bank covers any short time today.`;
      $("otSub").textContent = c.complete ? `Your bank is now ${B.fmtMins(c.bankAfter ?? left)}.` : "Start later or leave earlier by up to that much. Whatever you don't use stays in your bank.";
    } else if (c.complete) {
      $("otTitle").textContent = c.otUsed ? `Used ${B.fmtMins(c.otUsed)} OT${from} today.` : `Your ${B.fmtMins(c.otAvail)} OT${from} wasn't needed today.`;
      $("otSub").textContent = c.otUsed && c.otUsed < c.otAvail ? `The other ${B.fmtMins(c.otAvail - c.otUsed)} expired.` : c.otUsed ? "" : "It has now expired.";
    } else {
      $("otTitle").textContent = `${B.fmtMins(c.otAvail)} OT${from} covers you today.`;
      $("otSub").textContent = "Start later or leave earlier by up to that much. Unused OT expires at the end of today.";
    }
  }
  $("otPick").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-o]"); if (!b) return;
    if (data?.staff?.ot_carry_from) {   // OT bank cover: choose start later / leave earlier / none, then Save (or it's saved at clock-in)
      const k = b.dataset.o;
      if (k === "no") cov = { mins: 0, side: cov.side };
      else {
        const max = +($("otAmt").options[$("otAmt").options.length - 1]?.value || 0);
        if (!max) return B.toast("There isn't enough in your OT bank yet (30 minutes or more).", "err");
        cov = { mins: cov.mins || Math.min(max, 180), side: k === "early" ? "end" : "start" };
      }
      covDirty = true; return renderToday();
    }
    otPick = b.dataset.o; renderToday();
  });
  $("otAmt").addEventListener("change", (e) => {
    if (data?.staff?.ot_carry_from) { cov = { ...cov, mins: +e.target.value }; covDirty = true; return renderToday(); }
    otAmt = +e.target.value; renderToday();
  });

  // ---------- season (XP, level, streak, badges) ----------
  let fresh = new Set();
  const game = () => B.stats(data.rows, data.staff, data.settings, B.dateIn(new Date(data.now), data.settings.timezone));
  function renderSeason() {
    const g = game(), L = g.level;
    $("tLevel").textContent = `Level ${L.n} · ${L.title}`;
    $("lvlRing").style.setProperty("--p", L.pct);
    $("lvlRing").innerHTML = `<div><b>${L.n}</b><small>Level</small></div>`;
    $("xpNow").textContent = `${g.xp} XP`;
    $("xpNext").textContent = L.next ? `${L.next - g.xp} XP to Level ${L.n + 1}` : "Top level reached";
    requestAnimationFrame(() => { $("xpFill").style.width = L.pct + "%"; });
    $("streakNow").innerHTML = `${B.icon("flame", 16)} ${g.streak}-day on-time streak`;
    $("streakBest").textContent = g.best > g.streak ? `Best: ${g.best}` : g.streak ? "Personal best!" : "Clock in on time to start one";
    const colors = { first: "#56606b", early: "#e0912b", fire: "#d9622b", iron: "#1f6fb2", week: "#0d7656", lunch: "#b07d0c", tidy: "#6d4bc4", ot: "#c2416b" };
    $("badges").innerHTML = g.badges.map((b) => `<div class="badge ${b.earned ? "" : "locked"} ${fresh.has(b.key) ? "fresh" : ""}" title="${B.esc(b.desc)}" style="--bc:${colors[b.key]}">
      <span class="ic">${B.icon(b.icon, 20)}</span><b>${B.esc(b.name)}</b>
      <small>${b.earned ? "Unlocked" : b.goal > 1 ? `${b.key === "ot" ? B.fmtMins(b.have) + " / 2:00" : b.have + " / " + b.goal}` : B.esc(b.desc)}</small></div>`).join("");
    fresh = new Set();
  }

  // ---------- profile editor ----------
  let draft = null;
  function openProfile() {
    const st = data.staff;
    draft = { avatar: st.avatar || (st.photo ? null : "sunrise"), photo: st.photo || null, tagline: st.tagline || "", color: st.color || "jade" };
    $("tagIn").value = draft.tagline;
    renderProfile(); $("profDlg").showModal();
  }
  function renderProfile() {
    const view = { ...data.staff, ...draft, tagline: $("tagIn").value };
    $("profPreview").innerHTML = `${B.avatarHtml(view, 64)}<div><b style="font-family:var(--display);font-size:20px">${B.esc(view.display_name)}</b>
      <div class="muted" style="font-size:13px;font-style:italic">${B.esc(view.tagline || "Add a tagline below")}</div></div>`;
    $("avGrid").innerHTML = B.AVATARS.map((k) => `<button type="button" role="radio" aria-checked="${!draft.photo && draft.avatar === k}" aria-label="${k} avatar" data-av="${k}">${B.avatarSvg(k, 48)}</button>`).join("");
    $("swatches").innerHTML = Object.entries(B.COLORS).map(([k, c]) => `<button type="button" role="radio" aria-checked="${draft.color === k}" aria-label="${k}" data-c="${k}" style="--sw:${c}"></button>`).join("");
    $("photoRm").hidden = !draft.photo;
  }
  $("avGrid").addEventListener("click", (e) => { const b = e.target.closest("[data-av]"); if (!b) return; draft.avatar = b.dataset.av; draft.photo = null; renderProfile(); });
  $("swatches").addEventListener("click", (e) => { const b = e.target.closest("[data-c]"); if (!b) return; draft.color = b.dataset.c; renderProfile(); });
  $("tagIn").addEventListener("input", () => renderProfile());
  $("photoIn").addEventListener("change", async (e) => {
    try { draft.photo = await B.resizePhoto(e.target.files[0]); renderProfile(); }
    catch (err) { B.toast(err.message, "err"); }
    e.target.value = "";
  });
  $("photoRm").onclick = () => { draft.photo = null; draft.avatar ||= "sunrise"; renderProfile(); };
  $("profForm").addEventListener("submit", async (e) => {
    if (e.submitter?.value !== "save") return;
    e.preventDefault();
    const p = { ...draft, tagline: $("tagIn").value.trim() };
    $("profSave").disabled = true;
    const r = await api.setProfile(me.id, pin, p).catch((err) => ({ ok: false, error: err.message }));
    $("profSave").disabled = false;
    if (!r.ok) return B.toast(r.error, "err");
    Object.assign(data.staff, p); Object.assign(me, p);
    $("profDlg").close(); B.toast("Profile saved"); renderToday(); loadRoster();
  });
  $("meAv").onclick = openProfile;
  $("editProfile").onclick = openProfile;
  // ---------- weekly schedule ----------
  (function () { const st = document.createElement("style"); st.textContent = B.sched.CSS; document.head.appendChild(st); })();
  // Range: "day" (default, opens on today) or "week". wkAt = the day shown, or any day in the week shown.
  let wkFrom = null, wkView = "table", wkData = null, thisWeek = null, wkRange = "day", wkAt = null;
  const wkCache = {};
  try { wkView = localStorage.getItem("bhl.wkView") || "table"; } catch {}
  const schedToday = () => roster ? roster.today : B.dateIn(new Date(), tz());
  async function loadWeek(at) {
    const S = B.sched, today = schedToday();
    if (!at) delete wkCache[S.weekStart(today)]; // "Today" / "This week" / reload always fetch fresh
    wkAt = at || today;
    wkFrom = S.weekStart(wkAt);
    try { wkData = wkCache[wkFrom] || (wkCache[wkFrom] = await api.weekSchedule(wkFrom)); } catch { return; }
    S.setHolidays(wkData.holidays);
    if (wkFrom === S.weekStart(today)) { const first = !thisWeek; thisWeek = wkData; if (first && roster) loadRoster(); }
    const ov = S.indexDays(wkData.staff.flatMap((p) => p.days.map((d) => ({ ...d, staff_id: p.id }))));
    const day = wkRange === "day";
    if (day) {
      const rel = wkAt === today ? "Today · " : wkAt === S.addDays(today, 1) ? "Tomorrow · " : wkAt === S.addDays(today, -1) ? "Yesterday · " : "";
      $("weekTitle").textContent = rel + B.prettyDate(wkAt, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    } else {
      const end = S.addDays(wkFrom, 6);
      const endTxt = B.prettyDate(end, { day: "numeric", month: "long", year: "numeric" });
      $("weekTitle").textContent = wkFrom.slice(5, 7) === end.slice(5, 7) ? `${+wkFrom.slice(8)} – ${endTxt}` : `${B.prettyDate(wkFrom, { day: "numeric", month: "long" })} – ${endTxt}`;
    }
    const from = day ? wkAt : wkFrom, opts = { n: day ? 1 : 7, colorFrom: wkFrom };
    if (day && wkAt === today && roster) opts.status = liveStatus;
    $("weekView").innerHTML = wkView === "table" ? S.tableHtml(from, wkData.staff, ov, today, opts) : S.timelineHtml(from, wkData.staff, ov, today, opts);
    $("wkTable").setAttribute("aria-pressed", wkView === "table"); $("wkTime").setAttribute("aria-pressed", wkView !== "table");
    $("wkDay").setAttribute("aria-pressed", day); $("wkWeek").setAttribute("aria-pressed", !day);
    $("wkPrev").setAttribute("aria-label", day ? "Previous day" : "Previous week"); $("wkNext").setAttribute("aria-label", day ? "Next day" : "Next week");
    $("weekBox").hidden = !wkData.staff.length;
  }
  /** Live status for today's table: leave/rest from the schedule, otherwise what they've tapped today. */
  function liveStatus(p, plan) {
    const r = roster.staff.find((x) => x.id === p.id), t = r?.today;
    if (!t?.time_in && !t?.ot_open && plan.kind !== "shift") {
      if (plan.kind === "holiday" && plan.holiday) return `<span class="pill leave k-holiday">${B.esc(plan.holiday)}</span>`;
      const k = { rest: "Rest day", vacation: "Vacation", sick: "Sick", emergency: "Emergency leave", holiday: "Holiday", unpaid: "Unpaid leave", otbank: "OT Bank Day" }[plan.kind] || plan.kind;
      return `<span class="pill leave k-${plan.kind}">${k}</span>`;
    }
    const tzn = tz(), now = new Date();
    if (!t?.time_in) {
      if (plan.start) {
        const st = B.zonedToDate(roster.today, plan.start, tzn), en = B.zonedToDate(roster.today, plan.end, tzn);
        const grace = (roster.settings?.grace_mins ?? 5) * 60000;
        if (en > st && now > en) return `<span class="pill late">Absent</span>`;
        if (now > new Date(st.getTime() + grace)) return `<span class="pill late">Late · not in</span>`;
      }
      return `<span class="pill absent">Not in yet</span>`;
    }
    const at = (v) => B.clockIn(new Date(v), tzn);
    const dk = kindToday(r || p), pill = (cls, label) => `<span class="pill ${B.dayStatusClass(dk, cls)}">${B.dayStatusLabel(dk, label)}</span>`;   // a worked leave day reads "VL (OT Working)", in red
    if (t.ot_open) return `${B.isOffDay(dk) ? pill("in", "Working") : `<span class="pill in">Out-of-hours OT</span>`}<small>shift ${at(t.time_in)}–${at(t.time_out)}</small>`;
    if (t.time_out) return `${pill("out", "Clocked out")}<small>${at(t.time_in)}–${at(t.time_out)}</small>`;
    if (t.lunch_out && !t.lunch_in) return `${pill("lunch", "On lunch")}<small>since ${at(t.lunch_out)}</small>`;
    return `${pill("in", "Working")}<small>in ${at(t.time_in)}</small>`;
  }
  const step = (dir) => loadWeek(B.sched.addDays(wkAt, dir * (wkRange === "day" ? 1 : 7)));
  $("wkPrev").onclick = () => step(-1);
  $("wkNext").onclick = () => step(1);
  // Tapping Today / This week always jumps back to the current day / week
  $("wkDay").onclick = () => { wkRange = "day"; loadWeek(null); };
  $("wkWeek").onclick = () => { wkRange = "week"; loadWeek(null); };
  const setView = (v) => { wkView = v; try { localStorage.setItem("bhl.wkView", v); } catch {} loadWeek(wkAt); };
  $("wkTable").onclick = () => setView("table"); $("wkTime").onclick = () => setView("time");
  /** Today's plan for a person from this week's schedule (falls back to their usual hours). */
  function todayPlan(st) {
    const p = thisWeek?.staff.find((x) => x.id === st.id); if (!p) return null;
    const ov = B.sched.indexDays(p.days.map((d) => ({ ...d, staff_id: p.id })));
    return B.sched.effective(p, B.dateIn(new Date(), tz()), ov);
  }

  // ---------- my payslips ----------
  (function () { const st = document.createElement("style"); st.textContent = B.payroll.SLIP_CSS + " #slipDlg .slip{margin:0 auto}"; document.head.appendChild(st); })();
  let mySlips = [], myCompany = "";
  $("mySlips").onclick = async () => {
    $("mySlipView").innerHTML = `<p class="muted">Loading…</p>`; $("mySlipPick").hidden = $("mySlipActions").hidden = true; $("slipDlg").showModal();
    const r = await api.myPayslips(me.id, pin).catch((e) => ({ ok: false, error: e.message }));
    if (!r.ok) { $("mySlipView").innerHTML = `<p class="muted">${B.esc(r.error)}</p>`; return; }
    mySlips = r.payslips || []; myCompany = r.company;
    if (!mySlips.length) { $("mySlipView").innerHTML = `<p class="muted">No payslips yet. They appear here once payroll for a period is finalised.</p>`; return; }
    $("mySlipSel").innerHTML = mySlips.map((x, i) => `<option value="${i}">${B.payroll.period({ start_date: x.period_start, end_date: x.period_end })} · paid ${B.prettyDate(x.pay_date)}</option>`).join("");
    $("mySlipPick").hidden = $("mySlipActions").hidden = false; showMySlip();
  };
  function showMySlip() { $("mySlipView").innerHTML = B.payroll.slipHtml(mySlips[+$("mySlipSel").value], myCompany); }
  $("mySlipSel").onchange = showMySlip;
  $("mySlipPdf").onclick = () => {
    if (!window.jspdf?.jsPDF) return B.toast("Couldn't load the PDF tool. Check your connection and try again.", "err");
    const x = mySlips[+$("mySlipSel").value], doc = new window.jspdf.jsPDF({ unit: "pt", format: "a4" });
    B.payroll.slipPdf(doc, x, myCompany, true); doc.save(`Payslip_${x.period_start}_to_${x.period_end}.pdf`);
  };

  // ---------- WhatsApp group ----------
  // Copies the message in the group's format; the person pastes it into the WhatsApp group themselves.
  const waText = () => {
    const ot = data && openOt(), row = data && (ot ? data.rows.find((r) => r.work_date === ot.work_date) : todayRow());
    return row && (row.time_in || otOf(row.work_date).length) ? B.whatsappText(row, data.staff, data.settings, otOf(row.work_date), B.calcDays(data.rows, data.staff, data.settings).get(row.work_date)?.otUsed || 0) : "";
  };
  function renderWa() { $("waNotify").setAttribute("aria-disabled", String(!waText())); }
  $("waNotify").addEventListener("click", async () => {
    const t = waText();
    if (!t) return B.toast("Clock in first, then copy your message.", "err");
    const ok = await B.copyText(t);
    if (!ok) return B.toast("Couldn't copy on this device. Try again.", "err");
    B.toast("Copied! Now paste it in the BHL Attendance WhatsApp group.");
    $("waHint").hidden = true; $("waNotify").classList.remove("nudge");
    $("waLabel").textContent = "Copied ✓"; setTimeout(() => { $("waLabel").textContent = "Copy & Send to WhatsApp"; }, 2500);
  });

  // ---------- my schedule (this week + next 2) and change requests ----------
  let msIdx = 0, msReqs = [], msEditing = false, msWk = null, msFrom = null;
  const msKinds = () => ["shift", "rest", "vacation", "sick", "emergency", "unpaid", ...(data?.staff?.ot_carry_from ? ["otbank"] : [])];   // OT Bank Day: only with an OT bank
  const sameDay = (a, b) => a.kind === b.kind && (a.kind !== "shift" || (a.start === b.start && a.end === b.end && (a.cover || 0) === (b.cover || 0) && (!a.cover || (a.side || "start") === (b.side || "start"))));
  /** OT bank cover choices for a request (30-minute steps up to the daily limit). */
  const coverOpts = (cur) => { const block = Math.max(1, data?.settings?.ot_block_mins || 30), max = B.dailyUse(data?.settings || {}), o = [0];
    for (let m = block; m <= max; m += block) o.push(m); return o.map((m) => `<option value="${m}" ${m === (cur || 0) ? "selected" : ""}>${m ? B.fmtMins(m) + " from OT bank" : "No OT bank"}</option>`).join(""); };
  async function loadMySched(refresh) {
    if (!me || !pin) return;
    const S = B.sched, today = B.dateIn(new Date(), tz()), w0 = S.weekStart(today);
    const weeks = [0, 1, 2].map((i) => S.addDays(w0, 7 * i));
    $("msWeeks").innerHTML = weeks.map((w, i) => `<button type="button" data-i="${i}" aria-pressed="${i === msIdx}">${i === 0 ? "This week" : i === 1 ? "Next week" : "Week of " + B.prettyDate(w, { day: "numeric", month: "short" })}</button>`).join("");
    msFrom = weeks[msIdx];
    if (refresh) delete wkCache[msFrom];
    try { msWk = wkCache[msFrom] || (wkCache[msFrom] = await api.weekSchedule(msFrom)); }
    catch { $("msBody").innerHTML = `<p class="muted" style="margin:0">Couldn't load your schedule. Check your connection.</p>`; return; }
    S.setHolidays(msWk.holidays);
    if (msFrom === w0) thisWeek = msWk;
    if (refresh) { const r = await api.myScheduleRequests(me.id, pin).catch((e) => ({ ok: false, error: e.message })); if (r.ok) msReqs = r.requests || []; }
    renderMySched();
  }
  function renderMySched() {
    const S = B.sched, today = B.dateIn(new Date(), tz()), from = msFrom;
    const p = msWk?.staff.find((x) => x.id === me.id);
    if (!p) { $("msBody").innerHTML = `<p class="muted" style="margin:0">Your schedule isn't set up yet. Ask an admin.</p>`; return; }
    const ov = S.indexDays(p.days.map((d) => ({ ...d, staff_id: p.id })));
    const days = Array.from({ length: 7 }, (_, i) => S.addDays(from, i));
    const reqs = msReqs.filter((r) => r.week_start === from);
    const pending = reqs.find((r) => r.status === "pending");
    const latest = reqs.find((r) => r.status !== "cancelled");
    const reqDay = (d) => { const v = pending?.days?.[d]; return v ? { kind: v.kind, start: v.s, end: v.e, cover: v.cm || 0, side: v.cs || "start" } : null; };
    const label = (e) => S.KINDS[e.kind]?.label || e.kind;
    const covTxt = (e) => e.kind === "shift" && e.cover ? `<small class="cov">${S.coverText(e)}</small>` : "";
    const fmt = (e) => e.kind === "shift" ? `${S.ampm(e.start)} – ${S.ampm(e.end)}${covTxt(e)}` : `<span class="k ${S.KINDS[e.kind]?.cls || ""}">${label(e)}</span>`;
    const plain = (e) => e.kind === "shift" ? `${S.ampm(e.start)}–${S.ampm(e.end)}${e.cover ? ` (${B.fmtMins(e.cover)} OT bank)` : ""}` : label(e);
    // Same shift in Philippine time (handles UK summer/winter time; "+1" when it lands on the next day in Manila)
    const ph = (d, t) => { const at = B.zonedToDate(d, t, tz()), pd = B.dateIn(at, LOCAL_TZ); return `<span class="nw">${S.ampm(B.hhmmIn(at, LOCAL_TZ))}${pd > d ? "<sup>+1</sup>" : ""}</span>`; };
    const fmtPh = (d, e) => e.kind === "shift" ? `${ph(d, e.start)} – ${ph(d, e.end)}` : "";
    const dayLbl = (d) => `<span class="d">${S.DAY[S.dow(d)].slice(0, 3)[0] + S.DAY[S.dow(d)].slice(1, 3).toLowerCase()} ${+d.slice(8)}${d === today ? "<small>Today</small>" : ""}</span>`;
    const canEdit = days.some((d) => d >= today);
    let html = "";
    if (!msEditing) {
      if (pending) html += `<div class="ms-state pending"><b>Waiting for admin approval.</b> Sent ${B.prettyDate(B.dateIn(new Date(pending.created_at), tz()))}. Your changes are shown in orange.${pending.note ? `<br>Your note: <i>${B.esc(pending.note)}</i>` : ""}</div>`;
      else if (latest?.status === "rejected") html += `<div class="ms-state rejected"><b>Your change wasn't approved.</b>${latest.admin_note ? " " + B.esc(latest.admin_note) : ""} The schedule below is what's planned.</div>`;
      else if (latest?.status === "approved") html += `<div class="ms-state approved"><b>Approved.</b> Your requested changes are now in the schedule.</div>`;
      html += `<div class="ms-list two"><div class="ms-row ms-head"><span></span><span>UK time</span><span>PH time</span></div>${days.map((d) => {
        const cur = S.effective(p, d, ov), req = reqDay(d), chg = req && !sameDay(req, cur), show = chg ? req : cur;
        const phCell = fmtPh(d, show);
        return `<div class="ms-row ${d === today ? "today" : ""} ${d < today ? "past" : ""} ${chg ? "chg" : ""}">${dayLbl(d)}
          <span class="v ${phCell ? "" : "span2"}">${chg ? `<span class="old">${plain(cur)}</span><span class="arrow">→</span>${fmt(req)}` : fmt(cur)}</span>${phCell ? `<span class="v ph">${phCell}</span>` : ""}</div>`;
      }).join("")}</div>`;
      html += `<div class="row" style="gap:8px">${canEdit ? `<button type="button" class="btn" data-ms="edit">${pending ? "Edit my request" : "Request a change"}</button>` : ""}
        ${pending ? `<button type="button" class="btn ghost" data-ms="withdraw">Withdraw request</button>` : ""}</div>
        <p class="muted" style="margin:0;font-size:12.5px">${data?.staff?.auto_approve ? "Your changes go straight into the schedule (no approval needed)." : "Changes go to an admin for approval. When an admin updates the schedule, you'll see it here straight away."}${data?.staff?.ot_carry_from ? " You can also use your OT bank: part of a working day (start later or leave earlier), or a whole OT Bank Day." : ""}</p>`;
    } else {
      html += `<div class="ms-list">${days.map((d) => {
        const cur = S.effective(p, d, ov), v = reqDay(d) || cur;
        if (d < today) return `<div class="ms-row past">${dayLbl(d)}<span class="v">${fmt(cur)}</span></div>`;
        return `<div class="ms-row" data-d="${d}">${dayLbl(d)}<span class="ed">
          <select aria-label="Day type">${msKinds().map((k) => `<option value="${k}" ${v.kind === k ? "selected" : ""}>${k === "shift" ? "Working" : S.KINDS[k].label}</option>`).join("")}</select>
          <input type="time" aria-label="Start" value="${v.start || cur.start || S.hhmm(p.sched_start)}" ${v.kind === "shift" ? "" : "hidden"}>
          <input type="time" aria-label="End" value="${v.end || cur.end || S.hhmm(p.sched_end)}" ${v.kind === "shift" ? "" : "hidden"}>
          ${data?.staff?.ot_carry_from ? `<select data-f="cm" aria-label="OT bank cover" ${v.kind === "shift" ? "" : "hidden"}>${coverOpts(v.cover)}</select>
          <select data-f="cs" aria-label="Start later or leave earlier" ${v.kind === "shift" && v.cover ? "" : "hidden"}><option value="start" ${v.side !== "end" ? "selected" : ""}>start later</option><option value="end" ${v.side === "end" ? "selected" : ""}>leave earlier</option></select>` : ""}</span></div>`;
      }).join("")}</div>
      <label class="f">Note for the admin <span class="muted" style="font-weight:400">e.g. "Swapping Monday and Wednesday"</span>
        <textarea id="msNote" rows="2" maxlength="300" placeholder="Optional">${B.esc(pending?.note || "")}</textarea></label>
      <div class="row" style="gap:8px"><button type="button" class="btn primary" data-ms="send">${data?.staff?.auto_approve ? "Save changes" : "Send for approval"}</button><button type="button" class="btn ghost" data-ms="cancel">Cancel</button></div>`;
    }
    $("msBody").innerHTML = html;
    markChanged();
  }
  // Highlight edited rows and show times only for working days
  function markChanged() {
    if (!msEditing) return;
    const S = B.sched, p = msWk.staff.find((x) => x.id === me.id), ov = S.indexDays(p.days.map((d) => ({ ...d, staff_id: p.id })));
    $("msBody").querySelectorAll(".ms-row[data-d]").forEach((r) => {
      const v = msRead(r), [, a, b] = r.querySelectorAll("select, input"), cm = r.querySelector('[data-f="cm"]'), cs = r.querySelector('[data-f="cs"]');
      a.hidden = b.hidden = v.kind !== "shift";
      if (cm) cm.hidden = v.kind !== "shift";
      if (cs) cs.hidden = v.kind !== "shift" || !v.cover;
      r.classList.toggle("chg", !sameDay(v, S.effective(p, r.dataset.d, ov)));
    });
  }
  /** One edited day in the request form: { kind, start, end, cover, side }. */
  function msRead(r) {
    const sel = r.querySelector("select"), [a, b] = r.querySelectorAll('input[type="time"]'), cm = r.querySelector('[data-f="cm"]'), cs = r.querySelector('[data-f="cs"]');
    const kind = sel.value, cover = kind === "shift" && cm ? +cm.value || 0 : 0;
    return { kind, start: a.value, end: b.value, cover, side: cover && cs ? cs.value : "start" };
  }
  $("msBody").addEventListener("change", markChanged);
  $("msBody").addEventListener("input", markChanged);
  $("msWeeks").addEventListener("click", (e) => { const b = e.target.closest("button[data-i]"); if (!b) return; msIdx = +b.dataset.i; msEditing = false; loadMySched(false); });
  $("msBody").addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-ms]"); if (!b) return;
    const k = b.dataset.ms;
    if (k === "edit") { msEditing = true; return renderMySched(); }
    if (k === "cancel") { msEditing = false; return renderMySched(); }
    if (k === "withdraw") {
      const pnd = msReqs.find((r) => r.week_start === msFrom && r.status === "pending"); if (!pnd) return;
      b.disabled = true;
      const r = await api.cancelScheduleRequest(me.id, pin, pnd.id).catch((err) => ({ ok: false, error: err.message }));
      if (!r.ok) { b.disabled = false; return B.toast(r.error, "err"); }
      B.toast("Request withdrawn"); return loadMySched(true);
    }
    if (k === "send") {
      const S = B.sched, p = msWk.staff.find((x) => x.id === me.id), ov = S.indexDays(p.days.map((d) => ({ ...d, staff_id: p.id })));
      const days = {};
      for (const r of $("msBody").querySelectorAll(".ms-row[data-d]")) {
        const v = msRead(r);
        if (v.kind === "shift" && (!v.start || !v.end)) return B.toast("Add a start and end time for each working day.", "err");
        if (!sameDay(v, S.effective(p, r.dataset.d, ov))) days[r.dataset.d] = v.kind === "shift" ? { kind: "shift", s: v.start, e: v.end, ...(v.cover ? { cm: v.cover, cs: v.side } : {}) } : { kind: v.kind };
      }
      if (!Object.keys(days).length) return B.toast("Nothing changed yet. Change a day first, or tap Cancel.", "err");
      b.disabled = true;
      const r = await api.requestWeek(me.id, pin, msFrom, days, $("msNote").value.trim()).catch((err) => ({ ok: false, error: err.message }));
      b.disabled = false;
      if (!r.ok) return B.toast(r.error, "err");
      msEditing = false; B.toast(r.auto ? "Saved. Your schedule is updated." : "Sent to the admin for approval");
      if (r.auto) { delete wkCache[msFrom]; loadWeek(null); }
      loadMySched(true);
    }
  });
  function lock() { pin = ""; data = null; if (me) pick(me); else show("vPick"); }
  $("switchUser").onclick = () => { pin = ""; data = null; B.lsSet("bhl.me", null); me = null; show("vPick"); loadRoster(); };
  function bumpIdle() { clearTimeout(idleT); idleT = setTimeout(() => { if (!$("vToday").hidden) lock(); }, 5 * 60 * 1000); }
  ["click", "keydown", "touchstart"].forEach((ev) => document.addEventListener(ev, () => pin && bumpIdle(), { passive: true }));

  // Logo and "Staff" link = back to the homepage (who's clocking in), signed out
  document.querySelectorAll('a.brand, .sitenav a[aria-current="page"]').forEach((a) => a.addEventListener("click", (e) => {
    e.preventDefault(); pin = ""; data = null; me = null; B.lsSet("bhl.me", null); show("vPick"); loadRoster(); loadWeek(null);
  }));

  // ---------- boot ----------
  (async () => {
    if (!api.ready) return;
    tick(); setInterval(tick, 10000);
    await loadRoster();
    loadWeek(null);
    const saved = B.lsGet("bhl.me");
    const s = roster?.staff.find((x) => x.id === saved);
    if (s) pick(s); else show("vPick");
    setInterval(() => { if (!document.hidden) loadRoster(); }, 60000);
  })();
})();
