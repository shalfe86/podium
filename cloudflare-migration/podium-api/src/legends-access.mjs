import { createPodiumAuth, handlePodiumAuth } from "./auth.mjs";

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

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.origin !== env.PODIUM_AUTH_URL) return new Response(null, { status: 404 });
    if (!env.PODIUM_AUTH_SECRET) return new Response(null, { status: 503 });
    try {
      const auth = createPodiumAuth(env.PODIUM_DB, { baseURL: url.origin, secret: env.PODIUM_AUTH_SECRET });
      if (url.pathname.startsWith("/api/podium-auth/")) {
        if (request.method !== "GET" && request.headers.get("origin") !== url.origin) return new Response(null, { status: 403 });
        return await handlePodiumAuth(request, auth);
      }
      if (request.method !== "GET" || url.pathname !== "/") return new Response(null, { status: 404 });
      const session = await auth.api.getSession({ headers: request.headers });
      if (!session) {
        return page("Legends sign-in", '<h1>Legends</h1><p>Sign in with your existing Podium account to view the league.</p><section><form id="login"><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="username" required><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required><button type="submit">Sign in</button><p id="message" class="error" aria-live="polite"></p></form></section>');
      }
      const db = env.PODIUM_DB;
      const member = await db.prepare("SELECT l.current_season FROM league_members m JOIN leagues l ON l.id=m.league_id WHERE m.league_id=? AND m.user_id=?").bind(leagueId, session.user.id).first();
      if (!member) return page("Access denied", "<h1>Legends access required</h1>", { signedIn: true, status: 403 });
      const [standings, weeks] = (await db.batch([
        db.prepare("SELECT p.display_name, s.league_points, ROUND(s.total_fantasy_points,2) AS fantasy_points FROM season_standings s JOIN profiles p ON p.id=s.user_id WHERE s.league_id=? AND s.season=? ORDER BY s.league_points DESC,s.total_fantasy_points DESC,p.display_name").bind(leagueId, member.current_season),
        db.prepare("SELECT DISTINCT s.id,s.week FROM slates s JOIN lineups l ON l.slate_id=s.id WHERE l.league_id=? AND s.season=? ORDER BY s.week DESC").bind(leagueId, member.current_season),
      ])).map((entry) => entry.results);
      const selected = weeks.find((week) => String(week.week) === url.searchParams.get("week")) ?? weeks[0];
      let weekly = "";
      if (selected) {
        const [results, lineup] = (await db.batch([
          db.prepare("SELECT p.display_name,r.finish,ROUND(r.fantasy_score,2) AS fantasy_score,r.league_points,r.provisional FROM weekly_results r JOIN profiles p ON p.id=r.user_id WHERE r.league_id=? AND r.slate_id=? ORDER BY r.finish,p.display_name").bind(leagueId, selected.id),
          db.prepare("SELECT p.name,p.position,lp.salary_snapshot FROM lineups l JOIN lineup_players lp ON lp.lineup_id=l.id JOIN nfl_players p ON p.id=lp.player_id WHERE l.league_id=? AND l.slate_id=? AND l.user_id=? ORDER BY lp.slot").bind(leagueId, selected.id, session.user.id),
        ])).map((entry) => entry.results);
        weekly = `<section><h2>Week ${htmlEscape(selected.week)}</h2><nav aria-label="Choose week">${weeks.map((week) => `<a href="/?week=${encodeURIComponent(week.week)}"${week.id === selected.id ? ' aria-current="page"' : ""}>${htmlEscape(week.week)}</a>`).join("")}</nav><p class="muted">${results.some((row) => row.provisional) ? "Provisional results" : "Weekly results"}</p>${table(["#","Member","Fantasy","Points"], results.map((r) => [r.finish,r.display_name,r.fantasy_score,r.league_points]), "No results yet.")}</section><section><h2>Your lineup</h2>${table(["Player","Position","Salary"], lineup.map((r) => [r.name,r.position,"$"+Number(r.salary_snapshot).toLocaleString("en-US")]), "You do not have a lineup for this week.")}</section>`;
      }
      return page("Legends", `<h1>Legends</h1><p>League results, season standings, and submitted lineups. This recovery view is read-only.</p><section><h2>Season standings</h2>${table(["Member","Fantasy","Points"], standings.map((r) => [r.display_name,r.fantasy_points,r.league_points]),"No final standings yet.")}</section>${weekly}`, { signedIn: true });
    } catch {
      return page("Temporarily unavailable", "<h1>Temporarily unavailable</h1><p>Try again shortly.</p>", {status: 503});
    }
  },
};
