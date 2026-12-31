// Accept only validated, full source partitions. A replacement drops stale approvals.
import {readFileSync} from 'node:fs';

export async function load(db, linesFile, marketFile) {
  const read = file => readFileSync(file, 'utf8').trim().split('\n').map(x=>JSON.parse(x));
  const lines = read(linesFile), markets = read(marketFile);
  if (!lines.every(x => x.scope==='export_declaration_line' && x.source===lines[0].source &&
    x.review_required === true && /^[0-9]{8}$/.test(String(x.date))) ||
    !markets.every(x => x.scope==='market' && x.source==='Census ISTHSM' &&
      x.month===markets[0].month && x.state===markets[0].state)) throw Error('Mixed or invalid source partition');
  const chunk = async (tx, rows, sql) => {
    for(let i=0;i<rows.length;i+=1000)
      await tx.query(sql,[JSON.stringify(rows.slice(i,i+1000))]).catch(e=>{ console.error(e.message);throw e; });
  };
  await db.transaction(async tx=>{
    await tx.query('delete from lit_air.declarations where source=$1',[lines[0].source]);
    await tx.query('delete from lit_air.market where month=$1 and state=$2',[markets[0].month, markets[0].state]);
    await chunk(tx, lines,`insert into lit_air.declarations
      select source,line,form,date::date,trim(exporter),trim(recipient),trim(city),hs6,gross_kg,mode,destination
      from jsonb_to_recordset($1::jsonb) as r(source text,line int,form text,date text,
        exporter text,recipient text,city text,hs6 text,gross_kg numeric,mode int,destination text)`);
    await chunk(tx, markets,`insert into lit_air.market
      select month,state,country_code,hs6,air_kg,air_goods_usd,total_goods_usd
      from jsonb_to_recordset($1::jsonb) as r(month text,state text,country_code text,
        hs6 text,air_kg bigint,air_goods_usd bigint,total_goods_usd bigint)`);
  });
}
