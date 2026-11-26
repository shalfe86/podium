import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fantasyScore } from '../lib/domain/scoring';
import { parseEspnSummary } from '../lib/providers/espn-parser';
import { syncLegends } from '../cloudflare-migration/podium-api/src/live-scoring.mjs';

const fixtures = (file: string) => JSON.parse(readFileSync(new URL('./fixtures/game-center/' + file, import.meta.url), 'utf8'));
const migrations = (file: string) => readFileSync(new URL('../cloudflare-migration/podium-live/migrations/' + file, import.meta.url), 'utf8');

test('Cloudflare ingests an ESPN final boxscore and finalizes the same fantasy and league points exactly once', async () => {
  const raw = fixtures('espn-final-summary.json');
  const parsed = parseEspnSummary(raw);
  const player = parsed.players.find((entry) => fantasyScore(entry.stats) > 0);
  assert.ok(player);
  const { game } = parsed;
  const sqlite = new DatabaseSync(':memory:');
  const previousFetch = globalThis.fetch;
  try {
    for (const file of ['0001_hosted_podium_schema.sql','0002_standings_and_lineup_constraints.sql','0006_lineup_write_guards.sql']) sqlite.exec(migrations(file));
    sqlite.exec(`INSERT INTO profiles(id,display_name) VALUES('user','Player');
      INSERT INTO leagues(id,name,commissioner_id,current_season) VALUES('league','Legends','user',2025);
      INSERT INTO league_members(league_id,user_id,role) VALUES('league','user','commissioner');
      INSERT INTO nfl_teams(id,name) VALUES ('home','Home'),('away','Away');
      INSERT INTO sports_providers(id,name) VALUES ('espn','ESPN');
      INSERT INTO fantasy_scoring_rules(id,name,version,rules) VALUES('rules','Rules',1,'{}');
      INSERT INTO slates(id,season,week,lock_at,scoring_rules_id,status) VALUES('slate',2025,1,'2025-09-07T17:00Z','rules','live');
      INSERT INTO lineups(id,league_id,slate_id,user_id,submitted_at,locked_at) VALUES('lineup','league','slate','user','2025-09-07T16:00Z','2025-09-07T17:00Z');
      INSERT INTO weekly_point_distributions(league_id,slate_id,participant_count,scoring_percentage,maximum_scoring_positions,scoring_positions,tie_policy) VALUES('league','slate',1,0.6,10,1,'earliest_submission');
      INSERT INTO weekly_participants(league_id,slate_id,user_id,lineup_id) VALUES('league','slate','user','lineup');`);
    const insertTeam = sqlite.prepare("INSERT INTO provider_teams(provider_id,external_id,team_id) VALUES('espn',?,?)");
    insertTeam.run(game.home.externalId,'home');
    insertTeam.run(game.away.externalId,'away');
    sqlite.prepare("INSERT INTO games(id,provider_id,slate_id,home_team,away_team,kickoff,provider,status) VALUES('game',?,'slate','home','away',?,'espn','live')").run(game.externalId,game.kickoff);
    sqlite.prepare("INSERT INTO nfl_players(id,provider_id,name,position,team_id,provider) VALUES('player',?,?,'QB',?,'espn')").run(player.externalPlayerId,player.name,player.externalTeamId===game.home.externalId?'home':'away');
    sqlite.exec("INSERT INTO weekly_player_salaries (slate_id,player_id,game_id,salary,source) VALUES('slate','player','game',5000,'test'); INSERT INTO lineup_players (lineup_id,slot,player_id,salary_snapshot) VALUES('lineup',1,'player',5000)");
    const db = {
      prepare(query: string) {
        const sql = sqlite.prepare(query);
        return { bind: (...params: Array<string | number | null>) => ({
          first: async () => sql.get(...params),
          all: async () => ({results:sql.all(...params)}),
          run: async () => ({meta:sql.run(...params)}),
          execute: () => ({results:sql.all(...params)}),
        }) };
      },
      async batch(commands: Array<{execute: () => unknown}>) {
        sqlite.exec('BEGIN');
        try {
          const result=commands.map((stmt)=>stmt.execute());
          sqlite.exec('COMMIT');
          return result;
        } catch (err) {
          sqlite.exec('ROLLBACK');
          throw err;
        }
      },
    };
    globalThis.fetch = async (input) => Response.json(String(input).includes('scoreboard')?{events:[]}:raw);
    await syncLegends(db,'league');
    const result=sqlite.prepare("SELECT fantasy_score,league_points,provisional FROM weekly_results WHERE user_id='user'").get();
    assert.equal(result?.fantasy_score,fantasyScore(player.stats));
    assert.equal(result?.league_points,1);
    assert.equal(result?.provisional,0);
    assert.equal(sqlite.prepare("SELECT status FROM slates WHERE id='slate'").get()?.status,'final');
    await syncLegends(db,'league');
    assert.equal(sqlite.prepare("SELECT count(*) AS n FROM scoring_audit WHERE action='results_finalized'").get()?.n,1);
  } finally {
    globalThis.fetch=previousFetch;
    sqlite.close();
  }
});
