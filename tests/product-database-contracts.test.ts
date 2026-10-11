import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import type { PGlite } from '@electric-sql/pglite';
import { testDatabase } from './helpers/database';
import type { Position } from '../lib/domain/types';
import {
  eligibleGame,
  gameHasStarted,
  leaguePointEngine,
  scoringPositions,
} from '../lib/domain/scoring';

const owner = '11111111-1111-4111-8111-111111111111';
const member = '22222222-2222-4222-8222-222222222222';
const outsider = '33333333-3333-4333-8333-333333333333';
const roster: Position[] = [
  'QB',
  'RB',
  'RB',
  'WR',
  'WR',
  'WR',
  'TE',
  'RB',
  'DST',
];
let fixtureNumber = 0;

async function fixture(db: PGlite) {
  await db.query(
    'insert into auth.users(id) values ($1),($2),($3) on conflict do nothing',
    [owner, member, outsider],
  );
  await db.exec(
    "insert into nfl_teams(id,name) values ('A','Team A'),('B','Team B') on conflict do nothing",
  );
  const league = (
    await db.query<{ id: string }>(
      "select create_league($1,'Database contract fixture') id",
      [owner],
    )
  ).rows[0].id;
  await db.query('update leagues set current_season=2026 where id=$1', [
    league,
  ]);
  const invite = (
    await db.query<{ code: string }>(
      'select code from league_invites where league_id=$1',
      [league],
    )
  ).rows[0].code;
  await db.query('select join_league($1,$2)', [member, invite]);

  // SQL's own clock supplies valid future/past Sundays, without wall-clock waits or fixed expired dates.
  const times = (
    await db.query<{ early: string; late: string; started: string }>(`
    select to_char(early at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') early,
      to_char((early+interval '3 hours 25 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') late,
      to_char((((early at time zone 'America/New_York')-interval '21 days')
        at time zone 'America/New_York') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') started
    from (select (date_trunc('week',now() at time zone 'America/New_York')+
      interval '13 days 13 hours') at time zone 'America/New_York' early) fixture_clock
  `)
  ).rows[0];
  const slate = (
    await db.query<{ id: string }>(
      `
    insert into slates(season,week,name,lock_at,scoring_rules_id)
    select 2026,1,$1,$2,id from fantasy_scoring_rules where name='Classic PPR'
    order by version desc limit 1 returning id
  `,
      [`contract fixture ${++fixtureNumber}`, times.early],
    )
  ).rows[0].id;
  const earlyGame = (
    await db.query<{ id: string }>(
      `
    insert into games(slate_id,home_team,away_team,kickoff)
    values($1,'A','B',$2) returning id
  `,
      [slate, times.early],
    )
  ).rows[0].id;
  const lateGame = (
    await db.query<{ id: string }>(
      `
    insert into games(slate_id,home_team,away_team,kickoff)
    values($1,'A','B',$2) returning id
  `,
      [slate, times.late],
    )
  ).rows[0].id;

  async function player(position: Position, game = lateGame, salary = 5000) {
    const id = (
      await db.query<{ id: string }>(
        `
      insert into nfl_players(name,position,team_id) values($1,$2,'A') returning id
    `,
        [`Fixture ${position}`, position],
      )
    ).rows[0].id;
    await db.query(
      `
      insert into weekly_player_salaries(slate_id,player_id,game_id,salary,source)
      values($1,$2,$3,$4,'contract fixture')
    `,
      [slate, id, game, salary],
    );
    await db.query(
      `
      insert into slate_players(slate_id,player_id,game_id,availability_status,available_for_game)
      values($1,$2,$3,'active',true)
    `,
      [slate, id, game],
    );
    return id;
  }
  const picks: string[] = [];
  for (const [index, position] of roster.entries())
    picks.push(await player(position, index === 0 ? earlyGame : lateGame));
  const replacements = {
    QB: await player('QB'),
    RB: await player('RB'),
    WR: await player('WR'),
    TE: await player('TE'),
    DST: await player('DST'),
    startedQB: await player('QB', earlyGame),
  };
  const submit = (ids = picks, actor = owner) =>
    db.query<{ id: string }>('select submit_lineup($1,$2,$3,$4) id', [
      actor,
      league,
      slate,
      ids,
    ]);
  async function startEarly() {
    await db.query('update games set kickoff=$1 where id=$2', [
      times.started,
      earlyGame,
    ]);
    await db.query('update slates set lock_at=$1 where id=$2', [
      times.started,
      slate,
    ]);
  }
  async function backdateSubmission() {
    await db.query(
      "update lineups set submitted_at=$1::timestamptz-interval '1 hour' where slate_id=$2",
      [times.started, slate],
    );
  }
  return {
    league,
    slate,
    earlyGame,
    lateGame,
    picks,
    replacements,
    submit,
    startEarly,
    backdateSubmission,
  };
}

async function savedSubmission(db: PGlite, slate: string) {
  const lineups = (
    await db.query(
      `
    select id,user_id,submitted_at,locked_at from lineups where slate_id=$1 order by user_id
  `,
      [slate],
    )
  ).rows;
  const picks = (
    await db.query(
      `
    select lp.lineup_id,lp.slot,lp.player_id,lp.salary_snapshot from lineup_players lp
    join lineups l on l.id=lp.lineup_id where l.slate_id=$1 order by lp.lineup_id,lp.slot
  `,
      [slate],
    )
  ).rows;
  const audits = (
    await db.query(
      `
    select id,actor_id,action,detail from scoring_audit where slate_id=$1 order by id
  `,
      [slate],
    )
  ).rows;
  return { lineups, picks, audits };
}

for (const mode of ['canonical', 'migrations'] as const) {
  void test(`${mode}: database product contracts`, async (t) => {
    const db = await testDatabase(mode);
    t.after(() => db.close());

    await t.test(
      'nine unique roster slots, FLEX choices, and the exact $50,000 boundary',
      async () => {
        const f = await fixture(db);
        for (const position of ['RB', 'WR', 'TE'] as const) {
          const picks = [...f.picks];
          picks[7] = f.replacements[position];
          await f.submit(picks);
          assert.equal(
            (
              await db.query(
                'select * from lineup_players where lineup_id=(select id from lineups where slate_id=$1)',
                [f.slate],
              )
            ).rows.length,
            9,
          );
        }
        const unchanged = await savedSubmission(db, f.slate);
        for (const position of ['QB', 'DST'] as const) {
          const picks = [...f.picks];
          picks[7] = f.replacements[position];
          await assert.rejects(f.submit(picks), /Invalid roster position/);
        }
        for (const [first, second] of [
          [0, 1],
          [1, 3],
          [3, 6],
          [6, 8],
        ]) {
          const picks = [...f.picks];
          [picks[first], picks[second]] = [picks[second], picks[first]];
          await assert.rejects(f.submit(picks), /Invalid roster position/);
        }
        await assert.rejects(
          f.submit(f.picks.slice(0, 8)),
          /Nine unique players/,
        );
        await assert.rejects(
          f.submit([...f.picks.slice(0, 8), f.picks[0]]),
          /Nine unique players/,
        );
        await assert.rejects(
          f.submit([
            ...f.picks.slice(0, 8),
            '44444444-4444-4444-8444-444444444444',
          ]),
          /outside slate/,
        );
        assert.deepEqual(await savedSubmission(db, f.slate), unchanged);

        await db.query(
          'update weekly_player_salaries set salary=10000 where slate_id=$1 and player_id=$2',
          [f.slate, f.picks[8]],
        );
        await f.submit();
        const total = (
          await db.query<{ total: string }>(
            `
        select sum(salary_snapshot)::text total from lineup_players
        where lineup_id=(select id from lineups where slate_id=$1)
      `,
            [f.slate],
          )
        ).rows[0].total;
        assert.equal(Number(total), 50000);
        const atCap = await savedSubmission(db, f.slate);
        await db.query(
          'update weekly_player_salaries set salary=10001 where slate_id=$1 and player_id=$2',
          [f.slate, f.picks[8]],
        );
        await assert.rejects(f.submit(), /Salary cap exceeded/);
        assert.deepEqual(await savedSubmission(db, f.slate), atCap);
      },
    );

    await t.test(
      'membership, season, and frozen slate availability reject without replacing a saved lineup',
      async () => {
        const f = await fixture(db);
        await f.submit();
        const original = await savedSubmission(db, f.slate);
        await assert.rejects(
          f.submit(f.picks, outsider),
          /membership permission/,
        );
        await db.query('update leagues set current_season=2025 where id=$1', [
          f.league,
        ]);
        await assert.rejects(f.submit(), /membership permission/);
        await db.query('update leagues set current_season=2026 where id=$1', [
          f.league,
        ]);
        await db.query(
          "update slate_players set availability_status='out',available_for_game=false where slate_id=$1 and player_id=$2",
          [f.slate, f.picks[0]],
        );
        await assert.rejects(f.submit(), /not available/);
        assert.deepEqual(await savedSubmission(db, f.slate), original);
      },
    );

    await t.test(
      'a persistence failure after deleting old picks rolls back the whole submission',
      async () => {
        const f = await fixture(db);
        await f.submit();
        const original = await savedSubmission(db, f.slate);
        // Inject a storage failure only in this in-memory database, after RPC validation/upsert/delete.
        await db.exec(`
        create function pg_temp.reject_contract_insert() returns trigger language plpgsql as $$
          begin raise exception 'Contract fixture storage failure'; end $$;
        create trigger reject_contract_insert before insert on lineup_players
          for each row execute function pg_temp.reject_contract_insert();
      `);
        try {
          const picks = [...f.picks];
          picks[7] = f.replacements.TE;
          await assert.rejects(
            f.submit(picks),
            /Contract fixture storage failure/,
          );
          assert.deepEqual(await savedSubmission(db, f.slate), original);
        } finally {
          await db.exec(
            'drop trigger reject_contract_insert on lineup_players',
          );
        }
      },
    );

    await t.test(
      'late swaps retain started slots and the original participant snapshot',
      async () => {
        const f = await fixture(db);
        await db.query(
          'update weekly_player_salaries set game_id=$1 where slate_id=$2 and player_id=$3',
          [f.earlyGame, f.slate, f.picks[1]],
        );
        await db.query(
          'update slate_players set game_id=$1 where slate_id=$2 and player_id=$3',
          [f.earlyGame, f.slate, f.picks[1]],
        );
        const lineup = (await f.submit()).rows[0].id;
        await f.backdateSubmission();
        await f.startEarly();
        await db.query('select lock_slate($1)', [f.slate]);
        await assert.rejects(
          f.submit(f.picks, member),
          /Player game has started/,
        );
        const before = (
          await db.query<{ submitted_at: Date; locked_at: Date }>(
            'select submitted_at,locked_at from lineups where id=$1',
            [lineup],
          )
        ).rows[0];
        const participants = (
          await db.query(
            'select * from weekly_participants where slate_id=$1',
            [f.slate],
          )
        ).rows;
        const distribution = (
          await db.query(
            'select * from weekly_point_distributions where slate_id=$1',
            [f.slate],
          )
        ).rows;
        const picks = [...f.picks];
        picks[7] = f.replacements.TE;
        await f.submit(picks);
        const after = (
          await db.query<{ submitted_at: Date; locked_at: Date }>(
            'select submitted_at,locked_at from lineups where id=$1',
            [lineup],
          )
        ).rows[0];
        assert.deepEqual(after.locked_at, before.locked_at);
        assert.deepEqual(
          (
            await db.query(
              'select * from weekly_participants where slate_id=$1',
              [f.slate],
            )
          ).rows,
          participants,
        );
        assert.deepEqual(
          (
            await db.query(
              'select * from weekly_point_distributions where slate_id=$1',
              [f.slate],
            )
          ).rows,
          distribution,
        );
        // Characterization, not a resolved tie-policy contract: each late swap rewrites submitted_at.
        assert.ok(
          new Date(after.submitted_at).getTime() >
            new Date(before.submitted_at).getTime(),
        );
        // Characterization: lineup writes currently do not revise scoring's input version.
        assert.equal(
          (
            await db.query<{ stats_version: number }>(
              'select stats_version from slates where id=$1',
              [f.slate],
            )
          ).rows[0].stats_version,
          0,
        );

        const unchanged = await savedSubmission(db, f.slate);
        const replaceStarted = [...picks];
        replaceStarted[0] = f.replacements.QB;
        await assert.rejects(
          f.submit(replaceStarted),
          /Started players cannot be changed/,
        );
        const addStarted = [...picks];
        addStarted[0] = f.replacements.startedQB;
        await assert.rejects(
          f.submit(addStarted),
          /Started players cannot be changed/,
        );
        const moveStartedRb = [...f.picks];
        [moveStartedRb[1], moveStartedRb[7]] = [
          moveStartedRb[7],
          moveStartedRb[1],
        ];
        // The started RB fits FLEX but must stay in its original slot.
        await assert.rejects(
          f.submit(moveStartedRb),
          /Started players cannot be changed/,
        );
        assert.deepEqual(await savedSubmission(db, f.slate), unchanged);
      },
    );

    await t.test(
      'characterization: a first late submission is accepted but excluded from captured participants',
      async () => {
        const f = await fixture(db);
        await f.submit();
        await f.backdateSubmission();
        await f.startEarly();
        await db.query('select lock_slate($1)', [f.slate]);
        const allLate = [...f.picks];
        allLate[0] = f.replacements.QB;
        await f.submit(allLate, member);
        await db.query('select lock_slate($1)', [f.slate]);
        assert.equal(
          (await db.query('select * from lineups where slate_id=$1', [f.slate]))
            .rows.length,
          2,
        );
        const participants = (
          await db.query<{ user_id: string }>(
            'select user_id from weekly_participants where slate_id=$1',
            [f.slate],
          )
        ).rows;
        assert.deepEqual(participants, [{ user_id: owner }]);
        assert.equal(
          (
            await db.query<{ participant_count: number }>(
              'select participant_count from weekly_point_distributions where slate_id=$1 and league_id=$2',
              [f.slate, f.league],
            )
          ).rows[0].participant_count,
          1,
        );
      },
    );

    await t.test(
      'characterization: a swap before delayed participant capture loses the original pre-kickoff timestamp',
      async () => {
        const f = await fixture(db);
        await f.submit();
        await f.backdateSubmission();
        await f.startEarly();
        const picks = [...f.picks];
        picks[7] = f.replacements.WR;
        await f.submit(picks);
        await db.query('select lock_slate($1)', [f.slate]);
        assert.equal(
          (
            await db.query(
              'select * from weekly_participants where slate_id=$1',
              [f.slate],
            )
          ).rows.length,
          0,
        );
        assert.equal(
          (
            await db.query<{ participant_count: number }>(
              'select participant_count from weekly_point_distributions where slate_id=$1 and league_id=$2',
              [f.slate, f.league],
            )
          ).rows[0].participant_count,
          0,
        );
      },
    );

    await t.test(
      'captured SQL distributions and persisted points match domain rounding and maximum boundaries',
      async () => {
        for (const [count, percentage, maximum] of [
          [0, 0.6, 10],
          [5, 0.5, 10],
          [17, 0.6, 10],
          [5, 0.6, 2],
        ]) {
          const f = await fixture(db);
          await db.query(
            'update leagues set scoring_percentage=$1,maximum_scoring_positions=$2 where id=$3',
            [percentage, maximum, f.league],
          );
          const actors: string[] = [];
          for (let index = 0; index < count; index += 1) {
            const actor =
              index === 0
                ? owner
                : (
                    await db.query<{ id: string }>(
                      'insert into auth.users(id) values(gen_random_uuid()) returning id',
                    )
                  ).rows[0].id;
            if (index !== 0) {
              await db.query(
                "insert into profiles(id,display_name) values($1,'Fixture entrant')",
                [actor],
              );
              await db.query(
                'insert into league_members(league_id,user_id) values($1,$2)',
                [f.league, actor],
              );
            }
            await f.submit(f.picks, actor);
            actors.push(actor);
          }
          await f.backdateSubmission();
          await f.startEarly();
          await db.query('select lock_slate($1)', [f.slate]);
          const snapshot = (
            await db.query<{
              participant_count: number;
              scoring_positions: number;
            }>(
              `
          select participant_count,scoring_positions from weekly_point_distributions where league_id=$1 and slate_id=$2
        `,
              [f.league, f.slate],
            )
          ).rows[0];
          assert.equal(snapshot.participant_count, count);
          assert.equal(
            snapshot.scoring_positions,
            scoringPositions(count, percentage, maximum),
          );
          const ordered = actors.map((id, index) => ({
            id,
            score: 100 - index,
          }));
          const expected = leaguePointEngine(
            count,
            percentage,
            maximum,
            ordered,
          );
          await db.query('select persist_results($1,$2,0,$3,false)', [
            f.league,
            f.slate,
            expected,
          ]);
          const points = (
            await db.query<{
              user_id: string;
              finish: number;
              league_points: number;
            }>(
              `
          select user_id,finish,league_points from weekly_results where league_id=$1 and slate_id=$2 order by finish
        `,
              [f.league, f.slate],
            )
          ).rows;
          assert.deepEqual(
            points,
            expected.map((row) => ({
              user_id: row.id,
              finish: row.rank,
              league_points: row.points,
            })),
          );
        }
      },
    );

    await t.test(
      'Sunday eligibility agrees on exact Eastern kickoff times across daylight saving',
      async () => {
        const f = await fixture(db);
        const cases: [string, boolean][] = [
          ['2025-10-19T17:00:00Z', true],
          ['2025-10-19T20:05:00Z', true],
          ['2025-10-19T20:25:00Z', true],
          ['2025-11-09T18:00:00Z', true],
          ['2025-11-09T21:05:00Z', true],
          ['2025-11-09T21:25:00Z', true],
          ['2025-10-19T16:59:00Z', false],
          ['2025-10-19T17:01:00Z', false],
          ['2025-10-19T20:15:00Z', false],
          ['2025-10-19T00:00:00Z', false],
          ['2025-10-20T17:00:00Z', false],
        ];
        for (const [kickoff, expected] of cases) {
          assert.equal(eligibleGame(kickoff), expected, kickoff);
          const insert = db.query(
            "insert into games(slate_id,home_team,away_team,kickoff) values($1,'A','B',$2)",
            [f.slate, kickoff],
          );
          if (expected) await insert;
          else await assert.rejects(insert, /check constraint/);
        }
        // Unresolved precision difference: the domain checks HH:MM while SQL checks the full time.
        for (const kickoff of [
          '2025-10-19T17:00:30Z',
          '2025-11-09T18:00:00.001Z',
        ]) {
          assert.equal(eligibleGame(kickoff), true);
          await assert.rejects(
            db.query(
              "insert into games(slate_id,home_team,away_team,kickoff) values($1,'A','B',$2)",
              [f.slate, kickoff],
            ),
            /check constraint/,
          );
        }
      },
    );

    await t.test(
      'SQL and client both reject an observed live game despite a future scheduled kickoff',
      async () => {
        const f = await fixture(db);
        await db.query("update games set status='live' where id=$1", [
          f.earlyGame,
        ]);
        const game = (
          await db.query<{ kickoff: Date }>(
            'select kickoff from games where id=$1',
            [f.earlyGame],
          )
        ).rows[0];
        assert.equal(
          gameHasStarted({
            kickoff: new Date(game.kickoff).toISOString(),
            status: 'live',
          }),
          true,
        );
        await assert.rejects(f.submit(), /Player game has started/);
        assert.equal(
          (await db.query('select * from lineups where slate_id=$1', [f.slate]))
            .rows.length,
          0,
        );
      },
    );

    await t.test(
      'provisional scores stay out of standings; final scores preserve Podium Points',
      async () => {
        const f = await fixture(db);
        await f.submit();
        await f.submit(f.picks, member);
        await f.backdateSubmission();
        await f.startEarly();
        await db.query('select lock_slate($1)', [f.slate]);
        const results = [
          { id: owner, score: 100, tied: false },
          { id: member, score: 90, tied: false },
        ];
        await db.query('select persist_results($1,$2,0,$3,false)', [
          f.league,
          f.slate,
          results,
        ]);
        assert.equal(
          (
            await db.query(
              'select * from season_standings where league_id=$1',
              [f.league],
            )
          ).rows.length,
          0,
        );
        await assert.rejects(
          db.query('select persist_results($1,$2,0,$3,true)', [
            f.league,
            f.slate,
            results,
          ]),
          /All eligible games must be final/,
        );
        await db.query("update games set status='final' where slate_id=$1", [
          f.slate,
        ]);
        await db.query('select persist_results($1,$2,0,$3,true)', [
          f.league,
          f.slate,
          results,
        ]);
        const standings = (
          await db.query<{
            user_id: string;
            league_points: number;
            weeks_participated: number;
          }>(
            `
        select user_id,league_points,weeks_participated from season_standings where league_id=$1 order by user_id
      `,
            [f.league],
          )
        ).rows;
        assert.deepEqual(standings, [
          { user_id: owner, league_points: 1, weeks_participated: 1 },
          { user_id: member, league_points: 0, weeks_participated: 1 },
        ]);
      },
    );

    await t.test(
      'owner reads its own picks before kickoff while another member cannot',
      async () => {
        const f = await fixture(db);
        await f.submit();
        await db.exec('set role authenticated');
        try {
          await db.query(
            "select set_config('request.jwt.claim.sub',$1,false)",
            [owner],
          );
          assert.equal(
            (
              await db.query(
                'select lp.* from lineup_players lp join lineups l on l.id=lp.lineup_id where l.slate_id=$1',
                [f.slate],
              )
            ).rows.length,
            9,
          );
          await db.query(
            "select set_config('request.jwt.claim.sub',$1,false)",
            [member],
          );
          assert.equal(
            (
              await db.query('select * from lineups where slate_id=$1', [
                f.slate,
              ])
            ).rows.length,
            0,
          );
          assert.equal(
            (
              await db.query(
                'select lp.* from lineup_players lp join lineups l on l.id=lp.lineup_id where l.slate_id=$1',
                [f.slate],
              )
            ).rows.length,
            0,
          );
        } finally {
          await db.exec('reset role');
        }
      },
    );

    await t.test(
      'commissioner has no early opponent-pick exception',
      async () => {
        const f = await fixture(db);
        const lineup = (await f.submit(f.picks, member)).rows[0].id;
        await db.exec('set role authenticated');
        try {
          await db.query(
            "select set_config('request.jwt.claim.sub',$1,false)",
            [owner],
          );
          assert.deepEqual(
            (
              await db.query(
                'select player_id from lineup_players where lineup_id=$1',
                [lineup],
              )
            ).rows,
            [],
          );
          assert.deepEqual(
            (await db.query('select id from lineups where id=$1', [lineup]))
              .rows,
            [],
          );
        } finally {
          await db.exec('reset role');
        }
      },
    );

    await t.test(
      'opponent reads reveal only picks whose individual game has started',
      async () => {
        const f = await fixture(db);
        await f.submit();
        await f.startEarly();
        const visible = () =>
          db.query<{ player_id: string }>(
            `
        select lp.player_id from lineup_players lp join lineups l on l.id=lp.lineup_id
        where l.slate_id=$1 order by lp.slot
      `,
            [f.slate],
          );
        await db.exec('set role authenticated');
        try {
          await db.query(
            "select set_config('request.jwt.claim.sub',$1,false)",
            [outsider],
          );
          assert.deepEqual((await visible()).rows, []);
          await db.query(
            "select set_config('request.jwt.claim.sub',$1,false)",
            [owner],
          );
          assert.equal((await visible()).rows.length, 9);
          await db.query(
            "select set_config('request.jwt.claim.sub',$1,false)",
            [member],
          );
          assert.deepEqual((await visible()).rows, [{ player_id: f.picks[0] }]);
        } finally {
          await db.exec('reset role');
        }
      },
    );

    await t.test(
      'individual kickoff equality reveals the started pick without revealing later picks',
      async () => {
        const f = await fixture(db);
        const lineup = (await f.submit()).rows[0].id;
        await db.exec('begin');
        try {
          // This in-memory transaction tests the RLS clock boundary independently of Sunday eligibility.
          // The kickoff CHECK cannot accept the current clock on other days; rollback restores it below.
          await db.exec(
            'alter table games drop constraint games_kickoff_check',
          );
          await db.query('update games set kickoff=now() where id=$1', [
            f.earlyGame,
          ]);
          await db.query('update slates set lock_at=now() where id=$1', [
            f.slate,
          ]);
          assert.equal(
            (
              await db.query<{ at_boundary: boolean }>(
                'select kickoff=now() at_boundary from games where id=$1',
                [f.earlyGame],
              )
            ).rows[0].at_boundary,
            true,
          );
          await db.exec('set local role authenticated');
          const visible = () =>
            db.query<{ player_id: string }>(
              'select player_id from lineup_players where lineup_id=$1 order by slot',
              [lineup],
            );
          await db.query("select set_config('request.jwt.claim.sub',$1,true)", [
            owner,
          ]);
          assert.equal((await visible()).rows.length, 9);
          await db.query("select set_config('request.jwt.claim.sub',$1,true)", [
            member,
          ]);
          assert.deepEqual((await visible()).rows, [{ player_id: f.picks[0] }]);
          await db.query("select set_config('request.jwt.claim.sub',$1,true)", [
            outsider,
          ]);
          assert.deepEqual((await visible()).rows, []);
        } finally {
          await db.exec('rollback');
        }
      },
    );

    await t.test(
      'audit detail is server-only for owners, opponents, nonmembers, and anonymous clients',
      async () => {
        const f = await fixture(db);
        await f.submit();
        const replacement = [...f.picks];
        replacement[3] = f.replacements.WR;
        await f.submit(replacement);
        const saved = await savedSubmission(db, f.slate);
        assert.equal(
          saved.audits.length,
          2,
          'Old submission history remains stored',
        );
        const readAudit = () =>
          db.query(
            `select detail from scoring_audit where league_id=$1 and slate_id=$2`,
            [f.league, f.slate],
          );
        await db.exec('set role authenticated');
        try {
          for (const actor of [owner, member, outsider]) {
            await db.query(
              "select set_config('request.jwt.claim.sub',$1,false)",
              [actor],
            );
            await assert.rejects(
              readAudit(),
              /permission denied for table scoring_audit/,
            );
          }
        } finally {
          await db.exec('reset role');
        }
        await f.startEarly();
        await db.exec('set role authenticated');
        try {
          await db.query(
            "select set_config('request.jwt.claim.sub',$1,false)",
            [member],
          );
          await assert.rejects(
            readAudit(),
            /permission denied for table scoring_audit/,
          );
        } finally {
          await db.exec('reset role');
        }
        await db.exec('set role anon');
        try {
          await assert.rejects(
            readAudit(),
            /permission denied for table scoring_audit/,
          );
        } finally {
          await db.exec('reset role');
        }
        assert.deepEqual(
          (await savedSubmission(db, f.slate)).audits,
          saved.audits,
        );
      },
    );

    await t.test(
      'service-role submission, settings, finalization, and correction still persist audit history',
      async () => {
        const f = await fixture(db);
        await db.exec('set role service_role');
        try {
          await f.submit();
          await db.query('select configure_league($1,$2,$3,0.25,10)', [
            owner,
            f.league,
            'Verified settings',
          ]);
          await f.startEarly();
          await f.backdateSubmission();
          await db.query('select lock_slate($1)', [f.slate]);
          await db.query("update games set status='final' where slate_id=$1", [
            f.slate,
          ]);
          await db.query('select persist_results($1,$2,0,$3,true,$4)', [
            f.league,
            f.slate,
            JSON.stringify([{ id: owner, score: 110, tied: false }]),
            owner,
          ]);
          await db.query('select adjust_score($1,$2,$3,$4,5,$5)', [
            owner,
            f.league,
            f.slate,
            owner,
            'Verified commissioner correction',
          ]);
          const audits = (
            await db.query<{ action: string }>(
              'select action from scoring_audit where league_id=$1 order by id',
              [f.league],
            )
          ).rows;
          assert.deepEqual(
            audits.map(({ action }) => action),
            [
              'lineup_submitted',
              'settings_updated',
              'week_finalized',
              'score_adjusted',
            ],
          );
        } finally {
          await db.exec('reset role');
        }
      },
    );

    await t.test(
      'audit lockdown removes PUBLIC and column grants and safely reapplies',
      async () => {
        // Model older hosted default grants, including a separate column grant
        // that a table-level REVOKE alone would leave reachable through PUBLIC.
        await db.exec(`
        grant all on public.scoring_audit to anon, authenticated;
        grant select(detail) on public.scoring_audit to public;
        create policy league_read on public.scoring_audit for select to authenticated
          using (private.is_member(league_id));
      `);
        const migration = await readFile(
          new URL(
            '../supabase/migrations/20261009194159_scoring_audit_server_only.sql',
            import.meta.url,
          ),
          'utf8',
        );
        await db.exec(migration);
        await db.exec(migration);
        for (const role of ['anon', 'authenticated']) {
          const access = (
            await db.query<{ table_read: boolean; column_read: boolean }>(
              `
          select has_table_privilege($1,'public.scoring_audit','SELECT') table_read,
            has_any_column_privilege($1,'public.scoring_audit','SELECT') column_read
        `,
              [role],
            )
          ).rows[0];
          assert.deepEqual(access, { table_read: false, column_read: false });
        }
      },
    );
  });
}

void test('fresh schema and ordered migrations agree on lineup tables, reveal policies, and privileged RPC protections', async (t) => {
  const canonical = await testDatabase('canonical');
  t.after(() => canonical.close());
  const migrated = await testDatabase('migrations');
  t.after(() => migrated.close());
  const tables = `select c.relname,c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname in
      ('lineups','lineup_players','weekly_participants','weekly_point_distributions','weekly_results','scoring_audit')
    order by c.relname`;
  const columns = `select table_name,column_name,data_type,is_nullable from information_schema.columns
    where table_schema='public' and table_name in ('lineups','lineup_players','weekly_participants','weekly_point_distributions','weekly_results')
    order by table_name,ordinal_position`;
  const functions = `select p.proname,p.prosecdef,p.proconfig,
    has_function_privilege('anon',p.oid,'EXECUTE') anon_execute,
    has_function_privilege('authenticated',p.oid,'EXECUTE') authenticated_execute,
    has_function_privilege('service_role',p.oid,'EXECUTE') service_execute
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in
      ('submit_lineup','lock_slate','persist_results','adjust_score','configure_league','remove_member') order by p.proname`;
  const rls = (
    await canonical.query<{ relname: string; relrowsecurity: boolean }>(tables)
  ).rows;
  assert.deepEqual(rls, (await migrated.query(tables)).rows);
  assert.ok(rls.length === 6 && rls.every((row) => row.relrowsecurity));
  assert.deepEqual(
    (await canonical.query(columns)).rows,
    (await migrated.query(columns)).rows,
  );
  const policies = `select tablename,policyname,permissive,roles,cmd,qual,with_check
    from pg_policies where schemaname='public' and
      ((tablename='lineups' and policyname='lineup_read') or
       (tablename='lineup_players' and policyname='picks_read'))
    order by tablename,policyname`;
  const revealPolicies = (await canonical.query(policies)).rows;
  assert.equal(revealPolicies.length, 2);
  assert.deepEqual(revealPolicies, (await migrated.query(policies)).rows);
  const rpc = (
    await canonical.query<{
      proname: string;
      prosecdef: boolean;
      proconfig: string[];
      anon_execute: boolean;
      authenticated_execute: boolean;
      service_execute: boolean;
    }>(functions)
  ).rows;
  assert.deepEqual(rpc, (await migrated.query(functions)).rows);
  assert.equal(rpc.length, 6);
  for (const row of rpc) {
    assert.equal(
      row.prosecdef,
      false,
      `${row.proname} remains SECURITY INVOKER`,
    );
    assert.deepEqual(row.proconfig, ['search_path=""']);
    assert.equal(row.anon_execute, false);
    assert.equal(row.authenticated_execute, false);
    assert.equal(row.service_execute, true);
  }
  const auditGrants = `select role,
    has_table_privilege(role,'public.scoring_audit','SELECT') can_select,
    has_any_column_privilege(role,'public.scoring_audit','SELECT') can_select_column,
    has_table_privilege(role,'public.scoring_audit','INSERT') can_insert
    from unnest(array['anon','authenticated','service_role']) role order by role`;
  const auditAccess = (
    await canonical.query<{
      role: string;
      can_select: boolean;
      can_select_column: boolean;
      can_insert: boolean;
    }>(auditGrants)
  ).rows;
  assert.deepEqual(auditAccess, (await migrated.query(auditGrants)).rows);
  for (const row of auditAccess) {
    assert.equal(row.can_select, row.role === 'service_role');
    assert.equal(row.can_select_column, row.role === 'service_role');
    assert.equal(row.can_insert, row.role === 'service_role');
  }
  const auditPolicies =
    "select policyname from pg_policies where schemaname='public' and tablename='scoring_audit'";
  assert.deepEqual((await canonical.query(auditPolicies)).rows, []);
  assert.deepEqual((await migrated.query(auditPolicies)).rows, []);
  const auditFunctions = `select p.proname,
    has_function_privilege('anon',p.oid,'EXECUTE') anon_execute,
    has_function_privilege('authenticated',p.oid,'EXECUTE') authenticated_execute
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.prosrc ilike '%scoring_audit%' order by p.proname`;
  const auditRpcAccess = (
    await canonical.query<{
      proname: string;
      anon_execute: boolean;
      authenticated_execute: boolean;
    }>(auditFunctions)
  ).rows;
  assert.ok(auditRpcAccess.length > 0);
  assert.deepEqual(auditRpcAccess, (await migrated.query(auditFunctions)).rows);
  for (const row of auditRpcAccess) {
    assert.equal(row.anon_execute, false, row.proname);
    assert.equal(row.authenticated_execute, false, row.proname);
  }
  const auditViews = `select viewname from pg_views where schemaname='public'
    and definition ilike '%scoring_audit%'`;
  assert.deepEqual((await canonical.query(auditViews)).rows, []);
  assert.deepEqual((await migrated.query(auditViews)).rows, []);
});
