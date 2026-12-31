import React, { useRef, useState } from 'react';
import { useEntitlements } from '@/hooks/useEntitlements';
import { useAuth } from '@/auth/AuthProvider';
import { supabase } from '@/lib/supabase';

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
const field = 'min-w-0 w-full rounded-md border border-slate-300 bg-white p-2 text-sm text-slate-900';

export default function AirEvidence(props) {
  return import.meta.env.VITE_AIR_PILOT === 'true' ? <Gate {...props} /> : null;
}

function Gate({ company }) {
  const { isPlatformAdmin } = useEntitlements();
  const { user, orgId } = useAuth();
  if (!user || !isPlatformAdmin) return null;
  return <Panel key={JSON.stringify([user.id, orgId, company])} company={company} />;
}

function Panel({ company }) {
  const dialog = useRef(null);
  const request = useRef(0);
  const [market, setMarket] = useState(false);
  const [result, setResult] = useState(null);
  const [status, setStatus] = useState('');
  function reset() {
    request.current++;
    setResult(null);
    setStatus('');
  }
  async function submit(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const read = name => String(values.get(name) || '').trim().toUpperCase();
    reset();
    const id = request.current;
    setStatus('Searching…');
    try {
      const { data, error } = await supabase.rpc('lit_air_pilot', {
        company: market ? '' : company || read('company'),
        commodity: read('commodity'), destination_state: read('state'),
        origin_code: read('origin'), profile: Boolean(company),
      });
      if (id !== request.current) return;
      if (error || !Array.isArray(data?.rows) ||
          data.scope !== (market ? 'market' : 'declarations')) throw new Error();
      setResult(data);
      setStatus(data.rows.length ? '' : 'No matching evidence in this sample. Coverage is incomplete.');
    } catch {
      if (id === request.current) setStatus('Air data unavailable. Check access and try again.');
    }
  }
  return <>
    <button type="button" className="my-2 rounded-lg bg-cyan-950 px-3 py-2 text-xs font-semibold text-cyan-100"
      onClick={() => dialog.current.showModal()}>Air freight · Research preview</button>
    <dialog ref={dialog} onClose={reset} aria-label="Air freight research"
      className="m-auto max-h-[85vh] w-[min(94vw,40rem)] overflow-auto rounded-2xl bg-white p-5 text-left text-sm text-slate-900 shadow-xl backdrop:bg-slate-950/50">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Air freight research</h2>
        <button type="button" className="rounded border px-3 py-1" onClick={() => dialog.current.close()}>Close</button>
      </div>
      {!company && <div className="my-3 flex gap-3">
        {['Named records','Market totals'].map((title,i) =>
          <button aria-pressed={market === Boolean(i)} type="button" key={title}
            className="rounded-lg border px-3 py-2 aria-pressed:bg-slate-900 aria-pressed:text-white"
            onClick={() => { reset(); setMarket(Boolean(i)); }}>{title}</button>)}
      </div>}
      <p className="my-3 text-slate-600">{market
        ? 'U.S. Census · Monthly imports across all companies. Dollar values represent goods, excluding freight estimates.'
        : 'DIAN · Colombia to U.S. · Up to 25 reviewed customs lines. Multiple lines may share one declaration. Names do not establish account identity or who pays freight.'}</p>
      <form key={String(market)} onSubmit={submit} onChange={reset} className="grid gap-3">
        {market ? <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <label>HS6<input className={field} name="commodity" required pattern="[0-9]{6}" placeholder="854231" /></label>
          <label>Origin · Census code<input className={field} name="origin" required pattern="[0-9]{4}" placeholder="5830" /></label>
          <label>U.S. state<input className={field} name="state" required pattern="[a-zA-Z]{2}" placeholder="GA" /></label>
        </div> : company ? <p>Exact recipient name · {company}</p> :
          <label>Exporter or U.S. recipient<input className={field} name="company" required minLength={3} maxLength={160} /></label>}
        <button className="rounded-lg bg-cyan-800 px-3 py-2 font-medium text-white" type="submit">Check evidence</button>
      </form>
      <div role="status" className="my-2">{status}</div>
      {result?.rows.map(r => market ?
        <article key={r.month} className="border-t py-3">
          <strong>{r.month.slice(0,4)}-{r.month.slice(4)} · {r.state} · HS {r.hs6} · Origin {r.country_code}</strong>
          <p>{number.format(r.air_kg)} kg by air · USD {number.format(r.air_goods_usd)} in goods</p>
          <p>{r.total_goods_usd ? (100*r.air_goods_usd/r.total_goods_usd).toFixed(1)+'% by value moved by air' : 'Value share unavailable'}</p>
        </article> :
        <article key={r.source+':'+r.line} className="break-words border-t py-3">
          <strong>{r.exporter} → {r.recipient}</strong>
          <p>{r.city} · {r.declared} · HS {r.hs6} · {number.format(r.gross_kg)} kg gross</p>
          <small>{r.source} · Row {r.line}</small>
        </article>)}
    </dialog>
  </>;
}
