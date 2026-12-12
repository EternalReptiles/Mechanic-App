import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { supabase } from '../cloud/supabase';

/** One-click unsubscribe from an email link. A button (not on load), so email link scanners can't unsubscribe people. */
export default function Unsubscribe() {
  const { token = '' } = useParams();
  const [state, setState] = useState<'ask' | 'busy' | 'done' | 'bad' | 'error'>('ask');
  const [what, setWhat] = useState('');

  async function go() {
    setState('busy');
    const { data, error } = await supabase.rpc('unsubscribe', { p_token: token });
    if (error) return setState(/uuid/i.test(error.message) ? 'bad' : 'error');
    const r = data as { ok: boolean; what?: string };
    if (!r.ok) return setState('bad');
    setWhat(r.what ?? 'these emails');
    setState('done');
  }

  return (
    <div className="cust">
      {state === 'done' ? (
        <><h1>✓ You're unsubscribed</h1><p>You won't get any more {what}.</p></>
      ) : state === 'bad' ? (
        <><h1>Link not found</h1><p>This unsubscribe link isn't valid. Please reply to the email instead and we'll take you off the list.</p></>
      ) : (
        <>
          <h1>Unsubscribe</h1>
          <p>Stop getting these emails?</p>
          <button className="btn primary" disabled={state === 'busy'} onClick={() => void go()}>{state === 'busy' ? 'Unsubscribing…' : 'Unsubscribe'}</button>
          {state === 'error' && <p className="error">Something went wrong. Check your internet connection and try again.</p>}
        </>
      )}
    </div>
  );
}
