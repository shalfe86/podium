import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { playerIdentity } from '../lib/domain/salary';

describe('playerIdentity', () => {
  it('handles Anthony Richardson Sr. vs Anthony Richardson', () => {
    assert.equal(
      playerIdentity('IND', 'QB', 'Anthony Richardson Sr.'),
      playerIdentity('IND', 'QB', 'Anthony Richardson'),
    );
  });

  it('handles suffix normalization', () => {
    assert.equal(
      playerIdentity('JAX', 'RB', 'Travis Etienne Jr.'),
      playerIdentity('JAX', 'RB', 'Travis Etienne'),
    );
    assert.equal(
      playerIdentity('BUF', 'RB', 'James Cook III'),
      playerIdentity('BUF', 'RB', 'James Cook'),
    );
    assert.equal(
      playerIdentity('MIA', 'RB', 'Ollie Gordon II'),
      playerIdentity('MIA', 'RB', 'Ollie Gordon'),
    );
    assert.equal(
      playerIdentity('TB', 'WR', 'David Sills V'),
      playerIdentity('TB', 'WR', 'David Sills'),
    );
  });

  it('handles punctuation differences', () => {
    assert.equal(
      playerIdentity('MIA', 'RB', "De'Von Achane"),
      playerIdentity('MIA', 'RB', 'DeVon Achane'),
    );
    assert.equal(
      playerIdentity('DET', 'WR', 'Amon-Ra St. Brown'),
      playerIdentity('DET', 'WR', 'Amon Ra St Brown'),
    );
  });

  it('handles whitespace/case normalization', () => {
    assert.equal(
      playerIdentity('ATL', 'WR', '  Drake   LONDON  '),
      playerIdentity('ATL', 'WR', 'Drake London'),
    );
  });

  it('distinguishes same/similar names on different teams', () => {
    assert.notEqual(
      playerIdentity('JAX', 'WR', 'Brian Thomas Jr.'),
      playerIdentity('LV', 'TE', 'Ian Thomas'),
    );
    assert.notEqual(
      playerIdentity('JAX', 'WR', 'Brian Thomas'),
      playerIdentity('LV', 'WR', 'Brian Thomas'),
    );
  });

  it('distinguishes cases that must NOT match', () => {
    assert.notEqual(
      playerIdentity('IND', 'QB', 'Anthony Richardson'),
      playerIdentity('IND', 'RB', 'Trent Richardson'),
    );
    assert.notEqual(
      playerIdentity('IND', 'QB', 'Anthony Richardson'),
      playerIdentity('IND', 'QB', 'Joe Flacco'),
    );
  });

  it('handles explicit alias cases', () => {
    assert.equal(
      playerIdentity('KC', 'WR', 'Hollywood Brown'),
      playerIdentity('KC', 'WR', 'Marquise Brown'),
    );
  });
});
