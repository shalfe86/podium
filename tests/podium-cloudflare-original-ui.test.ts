import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { originalUi } from '../cloudflare-migration/podium-api/src/original-ui.mjs';

test('original league screens receive their existing contracts without seeing another member’s upcoming picks', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    for (const file of ['0001_hosted_podium_schema.sql','0002_standings_and_lineup_constraints.sql']) {
      sqlite.exec(readFileSync(new URL('../cloudflare-migration/podium-live/migrations/' + file, import.meta.url), 'utf8'));
    }
    const season = new Date().getUTCFullYear() + 1;
    const future = `${season}-11-29T18:00:00Z`;
    sqlite.exec(`INSERT INTO profiles(id,display_name) VALUES ('one','Member One'),('two','Member Two');
      INSERT INTO leagues(id,name,commissioner_id,current_season) VALUES ('league','Legends','one',${season});
      INSERT INTO league_members(league_id,user_id) VALUES ('league','one'),('league','two');
      INSERT INTO nfl_teams(id,name) VALUES ('home','Home'),('away','Away');
      INSERT INTO fantasy_scoring_rules(id,name,version,rules) VALUES ('rules','Rules',1,'{}');
      INSERT INTO slates(id,season,week,lock_at,scoring_rules_id) VALUES ('slate',${season},12,'${future}','rules');
      INSERT INTO games(id,slate_id,home_team,away_team,kickoff) VALUES ('game','slate','home','away','${future}');
      INSERT INTO nfl_players(id,name,position,team_id) VALUES ('player','Quarterback','QB','home');
      INSERT INTO weekly_player_salaries(slate_id,player_id,game_id,salary,source) VALUES ('slate','player','game',5000,'test');
      INSERT INTO lineups(id,league_id,slate_id,user_id) VALUES ('mine','league','slate','one'),('theirs','league','slate','two');
      INSERT INTO lineup_players(lineup_id,slot,player_id,salary_snapshot) VALUES ('mine',1,'player',5000),('theirs',1,'player',5000);`);
    const db = {
      prepare(query: string) {
        const sql = sqlite.prepare(query);
        const bind = (...params: Array<string | number | null>) => ({
          first: async () => sql.get(...params),
          all: async () => ({results:sql.all(...params)}),
        });
        return {bind,...bind()};
      },
      async batch(statements: Array<{ all: () => Promise<unknown> }>) {
        return Promise.all(statements.map((stmt)=>stmt.all()));
      },
    };
    const request = (path: string,id='one') => originalUi(new Request('https://podium.example/original-ui/'+path), { PODIUM_DB:db }, {id,email:'example@example.com'}, 'league');
    const dashboard = await (await request('leagues')).json();
    assert.equal(dashboard.leagues[0].leagues.name,'Legends');
    assert.equal(dashboard.leagues[0].lineup.playerCount,1);
    const league = await (await request('league?id=league')).json();
    assert.equal(league.activeSlateId,'slate');
    assert.equal(league.members.length,2);
    const stable = await (await request('contest?league=league&slate=slate&part=stable')).json();
    assert.equal(stable.players[0].name,'Quarterback');
    const live = await (await request('contest?league=league&slate=slate&part=live')).json();
    assert.deepEqual(live.lineups.find((entry:{userId:string})=>entry.userId==='one').slots[0],{slot:1,visibility:'visible',playerId:'player'});
    assert.deepEqual(live.lineups.find((entry:{userId:string})=>entry.userId==='two').slots[0],{slot:1,visibility:'hidden'});
    assert.equal((await request('league?id=league','outside')).status,403);
  } finally {
    sqlite.close();
  }
});
