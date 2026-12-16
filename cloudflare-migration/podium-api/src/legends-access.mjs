import { createPodiumAuth, handlePodiumAuth } from "./auth.mjs";
import { createRecoveryEmail } from "./recovery-email.mjs";
import { recoveryAdmin } from "./recovery-admin.mjs";
import { isRecoveryRoute, recoveryProxyAuthorized } from "./recovery-proxy.mjs";
import { ROSTER, submitLineup } from "./index.mjs";
import { publishNextCloudflareSlate } from "./publish.mjs";
import { ingestCompletedGames } from "./history.mjs";
import { fantasyScore } from "../../../lib/domain/scoring.ts";
import { providerFor, refreshSprintFinals, syncLegends } from "./live-scoring.mjs";
import { refreshLegendsAvailability } from "./availability.mjs";
import { originalUi } from "./original-ui.mjs";

const leagueId = "89c56077-ec56-4f7c-9fad-b028b4cc0792";
const htmlEscape = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[c]);

const styles = `
:root{color-scheme:dark;background:#0d1219;color:#e9f0f8;font-family:system-ui,sans-serif}
body{margin:0}main{max-width:720px;margin:auto;padding:28px 20px 56px}header{display:flex;justify-content:space-between;align-items:center;margin-bottom:28px}
.brand{font-size:30px;font-weight:760;letter-spacing:-1.5px;color:#f4f8fd}.brand b{color:#69acff}h1{margin:0 0 8px;font-size:38px}h2{margin:0 0 12px;font-size:20px}
p,.muted{color:#aebdcf}section{background:#151e2a;border:1px solid #2a3b4e;border-radius:16px;padding:20px;margin:16px 0}
label{display:block;margin:18px 0 8px;font-weight:600}input,select{box-sizing:border-box;width:100%;padding:12px;font:inherit;border-radius:8px;border:1px solid #43536a;background:#0e1721;color:inherit}
button{padding:11px 16px;font:inherit;font-weight:650;color:#081321;background:#6aafff;border:0;border-radius:8px;cursor:pointer}button:disabled{opacity:.65}
form>button{margin-top:18px}header button{background:#243447;color:#e9f0f8}.error{color:#ffb3ae;min-height:1.25em}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:10px 7px;border-bottom:1px solid #304052}th:last-child,td:last-child{text-align:right}
a{color:#90c4ff}nav{display:flex;gap:8px;flex-wrap:wrap}nav a{padding:7px 9px;background:#223144;border-radius:6px;text-decoration:none}nav a[aria-current=page]{background:#5ba5fd;color:#071321}
`;
const behavior = `
const form=document.getElementById("login");
if(form)form.addEventListener("submit",async(event)=>{
  event.preventDefault();
  const button=form.querySelector("button");
  const message=document.getElementById("message");
  button.disabled=true;
  message.textContent="";
  try{
    const result=await fetch("/api/podium-auth/sign-in/email",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(Object.fromEntries(new FormData(form)))});
    if(result.ok){location.replace("/");return;}
    message.textContent=result.status===429?"Too many attempts. Try again in a minute.":result.status===401?"Check your email and password.":"Sign-in is unavailable. Try again shortly.";
  }catch{message.textContent="Couldn’t reach Podium. Try again shortly.";}
  finally{button.disabled=false;}
});
const logout=document.getElementById("logout");
if(logout)logout.addEventListener("click",async()=>{
  logout.disabled=true;
  try{const result=await fetch("/api/podium-auth/sign-out",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});if(result.ok)location.replace("/");}
  finally{logout.disabled=false;}
});
const lineupForm=document.getElementById("edit-lineup");
if(lineupForm){
  const fields=[...lineupForm.querySelectorAll("select")];
  const message=document.getElementById("lineup-status");
  const total=document.getElementById("lineup-total");
  const button=lineupForm.querySelector("button");
  const update=()=>{
    const values=fields.map(field=>field.value).filter(Boolean);
    const salary=fields.reduce((sum,field)=>sum+Number(field.selectedOptions[0]?.dataset.salary||0),0);
    total.textContent="$"+salary.toLocaleString("en-US")+" of $50,000";
    button.disabled=values.length!==9||new Set(values).size!==9||salary>50000;
  };
  lineupForm.addEventListener("change",update);
  lineupForm.addEventListener("submit",async(event)=>{
    event.preventDefault();
    button.disabled=true;
    message.textContent="Saving…";
    try{
      const response=await fetch("/lineup",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({slateId:lineupForm.dataset.slate,playerIds:fields.map(field=>field.value)})});
      if(response.ok){message.textContent="Lineup saved.";return;}
      const failure=await response.json();
      message.textContent=response.status===409?"The slate changed. Refresh to see which picks are still available.":failure.error==="salary_cap_exceeded"?"Your lineup exceeds the $50,000 salary cap.":"Your lineup could not be saved. Check your picks and try again.";
    }catch{message.textContent="Couldn’t reach Podium. Try again shortly.";}
    finally{update();}
  });
  update();
}
`;
function page(title, contents, { signedIn = false, status = 200 } = {}) {
  const nonce = crypto.randomUUID();
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${htmlEscape(title)} · Podium</title><style nonce="${nonce}">${styles}</style><body><main><header><span class="brand"><b>▥</b> podium.</span>${signedIn ? '<button id="logout">Sign out</button>' : ""}</header>${contents}</main><script nonce="${nonce}">${behavior}</script></body></html>`, {
    status,
    headers: {
      "Content-Type": "text/html; charset=UTF-8",
      "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function table(headers, rows, empty) {
  if (!rows.length) return `<p>${htmlEscape(empty)}</p>`;
  return `<table><thead><tr>${headers.map((h) => `<th scope="col">${htmlEscape(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((value) => `<td>${htmlEscape(value)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function editor(slate, pool, selectedPlayers) {
  const current = new Map(selectedPlayers.map((row) => [row.slot, row.player_id]));
  const playerById = new Map(pool.map((row) => [row.player_id, row]));
  const started = (player) => player.game_status !== "upcoming" || Date.parse(player.kickoff) <= Date.now();
  if (!pool.some((player) => !started(player)) || slate.status === "final") return "";
  const slots = ROSTER.map((slot, index) => {
    const selected = playerById.get(current.get(index + 1));
    const locked = selected && started(selected);
    const options = pool.filter((player) => {
      if (player.player_id === selected?.player_id) return true;
      const fits = slot === "FLEX" ? ["RB","WR","TE"].includes(player.position) : slot === player.position;
      return !locked && fits && !started(player) && player.available_for_game !== 0;
    });
    return `<label for="slot-${index}">${slot}${locked ? " · locked" : ""}</label><select id="slot-${index}" required>${locked ? "" : '<option value="">Choose a player</option>'}${options.map((player) => `<option value="${htmlEscape(player.player_id)}" data-salary="${htmlEscape(player.salary)}"${player.player_id === selected?.player_id ? " selected" : ""}>${htmlEscape(player.name)} · $${Number(player.salary).toLocaleString("en-US")}</option>`).join("")}</select>`;
  });
  return `<section><h2>${current.size ? "Edit your lineup" : "Build your lineup"}</h2><form id="edit-lineup" data-slate="${htmlEscape(slate.id)}"><p id="lineup-total" aria-live="polite"></p>${slots.join("")}<button type="submit" disabled>Save lineup</button><p id="lineup-status" aria-live="polite"></p></form></section>`;
}

export default {
  async scheduled(event, env, ctx) {
    if (event.cron === "7,22,37,52 * * * *") {
      ctx.waitUntil(publishNextCloudflareSlate(env.PODIUM_DB,leagueId));
      if (event.scheduledTime && new Date(event.scheduledTime).getUTCMinutes() === 7) {
        ctx.waitUntil(refreshSprintFinals(env.PODIUM_DB).catch((error) => {
          console.error("podium_sprint_correction_failed", String(error));
          throw error;
        }));
        ctx.waitUntil(env.PODIUM_DB.prepare(
          "DELETE FROM podium_auth_rate_limits WHERE key GLOB 'podium-recovery-email:*' AND lastRequest < ?"
        ).bind(Date.now() - 86400000).run());
      }
      return;
    }
    if (event.cron === "*/5 * * * *") {
      ctx.waitUntil(ingestCompletedGames(env.PODIUM_DB,leagueId,providerFor,fantasyScore));
      return;
    }
    if (event.cron === "*/15 * * * *") {
      ctx.waitUntil(refreshLegendsAvailability(env.PODIUM_DB, leagueId).catch((error) => {
        console.error("podium_availability_refresh_failed", String(error));
        throw error;
      }));
      return;
    }
    ctx.waitUntil(syncLegends(env.PODIUM_DB, leagueId).catch((error) => {
      console.error("podium_live_sync_failed", String(error));
      throw error;
    }));
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.origin !== env.PODIUM_AUTH_URL) return new Response(null, { status: 404 });
    if (!env.PODIUM_AUTH_SECRET) return new Response(null, { status: 503 });
    try {
      let recovery;
      if (isRecoveryRoute(url.pathname)) {
        if (url.search || !recoveryProxyAuthorized(request, env.PODIUM_RECOVERY_PROXY_SECRET)) {
          return new Response(null, { status: 403 });
        }
        recovery = createRecoveryEmail(env, ctx);
        if (!recovery) {
          if (url.pathname.endsWith("/request-password-reset")) return new Response(null, { status: 503 });
          recovery = {
            waitUntil: (task) => ctx.waitUntil(task),
            async onPasswordReset() {
              console.info("podium_password_reset", { result: "completed", method: "manual" });
            },
          };
        }
      }
      const auth = createPodiumAuth(env.PODIUM_DB, {
        baseURL: url.origin,
        secret: env.PODIUM_AUTH_SECRET,
        recovery,
        async allowRecoveryEmail(key) {
          const now = Date.now();
          const result = await env.PODIUM_DB.prepare(`
            INSERT INTO podium_auth_rate_limits (id, key, count, lastRequest) VALUES (?, ?, 1, ?)
            ON CONFLICT (key) DO UPDATE SET lastRequest = excluded.lastRequest
            WHERE lastRequest <= ?
          `).bind(crypto.randomUUID(), key, now, now - 60_000).run();
          return result.meta.changes === 1;
        },
      });
      if (url.pathname.startsWith("/api/podium-auth/")) {
        if (request.method !== "GET" && request.headers.get("origin") !== url.origin) return new Response(null, { status: 403 });
        return await handlePodiumAuth(request, auth);
      }
      if (url.pathname === "/recovery-admin") {
        const session = await auth.api.getSession({ headers: request.headers });
        return await recoveryAdmin(request, env, session?.user);
      }
      const lineupWrite = request.method === "POST" && url.pathname === "/lineup";
      const original = url.pathname.startsWith("/original-ui/");
      if (!lineupWrite && !original && (request.method !== "GET" || url.pathname !== "/")) return new Response(null, { status: 404 });
      if ((lineupWrite || original) && request.method !== "GET" && request.headers.get("origin") !== url.origin) return Response.json({error:"forbidden"},{status:403});
      const session = await auth.api.getSession({ headers: request.headers });
      if (!session) {
        if (lineupWrite || original) return Response.json({error:"Sign in to Podium."},{status:401});
        return page("Legends sign-in", '<h1>Legends</h1><p>Sign in with your existing Podium account to view the league.</p><section><form id="login"><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="username" required><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required>' + (env.PODIUM_RECOVERY_FROM && env.PODIUM_GMAIL_APP_PASSWORD ? '<p><a href="https://podium-snowy.vercel.app/auth/forgot-password">Forgot password?</a></p>' : '') + '<button type="submit">Sign in</button><p id="message" class="error" aria-live="polite"></p></form></section>');
      }
      if (original) return await originalUi(request,env,session.user,leagueId);
      const db = env.PODIUM_DB;
      if (lineupWrite) return await submitLineup(request,env,session.user,leagueId);
      const member = await db.prepare("SELECT l.current_season FROM league_members m JOIN leagues l ON l.id=m.league_id WHERE m.league_id=? AND m.user_id=?").bind(leagueId, session.user.id).first();
      if (!member) return page("Access denied", "<h1>Legends access required</h1>", { signedIn: true, status: 403 });
      const [standings, weeks] = (await db.batch([
        db.prepare("SELECT p.display_name, s.league_points, ROUND(s.total_fantasy_points,2) AS fantasy_points FROM season_standings s JOIN profiles p ON p.id=s.user_id WHERE s.league_id=? AND s.season=? ORDER BY s.league_points DESC,s.total_fantasy_points DESC,p.display_name").bind(leagueId, member.current_season),
        db.prepare("SELECT s.id,s.week,s.status FROM slates s WHERE s.season=? AND (s.status IN ('upcoming','live') OR EXISTS(SELECT 1 FROM lineups l WHERE l.slate_id=s.id AND l.league_id=?)) ORDER BY s.week DESC").bind(member.current_season, leagueId),
      ])).map((entry) => entry.results);
      const selected = weeks.find((week) => String(week.week) === url.searchParams.get("week")) ?? weeks[0];
      let weekly = "";
      if (selected) {
        const [results, lineup] = (await db.batch([
          db.prepare("SELECT p.display_name,r.finish,ROUND(r.fantasy_score,2) AS fantasy_score,r.league_points,r.provisional FROM weekly_results r JOIN profiles p ON p.id=r.user_id WHERE r.league_id=? AND r.slate_id=? ORDER BY r.finish,p.display_name").bind(leagueId, selected.id),
          db.prepare("SELECT p.name,p.position,lp.salary_snapshot,lp.slot,lp.player_id FROM lineups l JOIN lineup_players lp ON lp.lineup_id=l.id JOIN nfl_players p ON p.id=lp.player_id WHERE l.league_id=? AND l.slate_id=? AND l.user_id=? ORDER BY lp.slot").bind(leagueId, selected.id, session.user.id),
        ])).map((entry) => entry.results);
        const pool = selected.status === "final" ? [] : (await db.prepare(`SELECT w.player_id,w.salary,p.name,p.position,g.kickoff,g.status AS game_status,sp.available_for_game
          FROM weekly_player_salaries w JOIN nfl_players p ON p.id=w.player_id JOIN games g ON g.id=w.game_id
          LEFT JOIN slate_players sp ON sp.slate_id=w.slate_id AND sp.player_id=w.player_id WHERE w.slate_id=? ORDER BY p.name`).bind(selected.id).all()).results;
        weekly = `<section><h2>Week ${htmlEscape(selected.week)}</h2><nav aria-label="Choose week">${weeks.map((week) => `<a href="/?week=${encodeURIComponent(week.week)}"${week.id === selected.id ? ' aria-current="page"' : ""}>${htmlEscape(week.week)}</a>`).join("")}</nav><p class="muted">${results.some((row) => row.provisional) ? "Provisional results" : "Weekly results"}</p>${table(["#","Member","Fantasy","Points"], results.map((r) => [r.finish,r.display_name,r.fantasy_score,r.league_points]), "No results yet.")}</section>${editor(selected,pool,lineup) || `<section><h2>Your lineup</h2>${table(["Player","Position","Salary"], lineup.map((r) => [r.name,r.position,"$"+Number(r.salary_snapshot).toLocaleString("en-US")]), "You do not have a lineup for this week.")}</section>`}`;
      }
      return page("Legends", `<h1>Legends</h1><section><h2>Season standings</h2>${table(["Member","Fantasy","Points"], standings.map((r) => [r.display_name,r.fantasy_points,r.league_points]),"No final standings yet.")}</section>${weekly}`, { signedIn: true });
    } catch {
      return page("Temporarily unavailable", "<h1>Temporarily unavailable</h1><p>Try again shortly.</p>", {status: 503});
    }
  },
};
