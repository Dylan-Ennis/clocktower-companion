import { readFileSync } from 'node:fs';

const sql = readFileSync('supabase/migrations/20261201000001_schema.sql', 'utf8').toLowerCase();
const tables = [...sql.matchAll(/create table (?:public\.)?(\w+)/g)].map(m => m[1]);
const rlsOn = (t: string) => new RegExp(`alter table (public\\.)?${t} enable row level security`);

describe('schema migration', () => {
  it('creates every table', () => {
    expect([...tables].sort()).toEqual(['characters', 'day_abilities', 'deaths', 'events', 'game_setup', 'games', 'groups',
      'info_given', 'night_actions', 'nominations', 'phases', 'players', 'role_changes', 'script_characters', 'scripts',
      'seats', 'status_effects', 'suspicion_picks', 'votes'].sort());
  });
  it('every table has RLS enabled', () => {
    tables.forEach(t => expect(sql).toMatch(rlsOn(t)));
  });
  it('no policies and no grants to anon/authenticated', () => {
    expect(sql).not.toMatch(/create policy/);
    expect(sql).not.toMatch(/grant [^;]* to [^;]*\b(anon|authenticated)\b/);
  });
  it('every table is granted to service_role', () => {
    tables.forEach(t => expect(sql).toMatch(new RegExp(`grant [^;]* on (table )?(public\\.)?${t} to service_role`)));
  });
  it('events is append-only', () => {
    expect(sql).not.toMatch(/grant [^;]*(update|delete)[^;]* on (table )?(public\.)?events\b/);
  });
  it('phase columns are checked', () => {
    expect(sql).toContain("'^[nd][1-9][0-9]*$'");
  });
});

describe('schema constraints for later plans', () => {
  it('seat numbers can be swapped in one transaction', () => {
    expect(sql).toMatch(/unique \(game_id, seat_number\) deferrable initially deferred/);
  });
  it('one night action and one suspicion pick per player per phase', () => {
    expect(sql).toMatch(/create table night_actions \([^;]*unique \(game_id, phase, player_id\)/);
    expect(sql).toMatch(/create table suspicion_picks \([^;]*unique \(game_id, phase, player_id\)/);
  });
});
