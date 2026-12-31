// Run locally with two real October 2026 inputs. No connection to a hosted database.
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {load} from './load.mjs';
const db = new PGlite();
const exec = sql => db.exec(sql);
const query = async (sql, values=[]) => (await db.query(sql,values)).rows;
await exec(`create role anon; create role authenticated; create schema auth;
  create function auth.uid() returns uuid language sql stable as
    $$select nullif(current_setting('test.uid',true),'')::uuid$$;
  create function public.is_platform_admin(uuid) returns boolean language sql stable as
    $$select $1='00000000-0000-4000-8000-000000000001'::uuid$$;`);
const sql = readFileSync(new URL('pilot.sql',import.meta.url),'utf8');
await exec(sql);
await exec(sql);
const [lines, markets] = process.argv.slice(2);
await load(db,lines,markets);
const rpc = async (company='',commodity='',state='',origin='',profile=false) =>
  (await query('select public.lit_air_pilot($1,$2,$3,$4,$5) answer',
    [company,commodity,state,origin,profile]))[0].answer;
const approve = () => exec(`reset role;
  insert into lit_air.review(source,line,reviewed_by)
    select source,line,'offline test' from lit_air.declarations
    where line=3506 and form='6007787746258' and recipient='GDI TECHNOLOGY INC'
      and exporter='PCSHEK TECNOLOGIA Y SERVICIOS S.A.S.' and city='MIAMI' and gross_kg=700;
  set role authenticated;`);
const admin = "set test.uid='00000000-0000-4000-8000-000000000001'";
assert.equal((await query('select count(distinct form)::int n from lit_air.declarations'))[0].n,6052);
await exec('set role anon');
await assert.rejects(rpc('GDI'),{code:'42501'});
await exec('set role authenticated');
await assert.rejects(rpc('GDI'),{code:'42501'});
await exec("set test.uid='00000000-0000-4000-8000-000000000002'");
await assert.rejects(rpc('GDI'),{code:'42501'});
await exec(admin);
await assert.rejects(query('select * from lit_air.declarations'),{code:'42501'});
assert.deepEqual((await rpc('GDI')).rows,[]);
await approve();
assert.equal((await rpc('GDI')).rows[0].gross_kg,700);
assert.equal((await rpc('GDI','','','',true)).rows.length,0);
assert.equal((await rpc('gdi technology inc','','','',true)).rows.length,1);
assert.deepEqual((await rpc('%%%')).rows,[]);
await assert.rejects(rpc('','8542','GA','5830'),{code:'22023'});
const market=await rpc('','854231','GA','5830');
assert.equal(market.rows[0].air_kg,27184);
assert.equal(market.rows[0].air_goods_usd,120348306);
assert.equal(market.scope,'market');
await exec('reset role');
await load(db,lines,markets);
assert.equal((await rpc('GDI')).rows.length,0);
await approve();
console.log('Postgres access, partition replacement, exact match and market assertions passed');
export {rpc, db};
if (!process.env.AIR_BROWSER) await db.close();
