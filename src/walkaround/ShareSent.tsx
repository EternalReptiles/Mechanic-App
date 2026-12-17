import Ico from '../components/Ico';
import { ClipboardList, PenLine } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { Customer } from '../types';
import SendMessage from '../components/SendMessage';
import { shareLink } from './model';
import { supabase } from '../cloud/supabase';

/** After creating a request: text / email / copy the customer's link. */
export default function ShareSent({
  token,
  jobId = '',
  link: fullLink,
  customer,
  message,
  subject,
  onDone,
  onDelivered,
  doneLabel = 'Done',
}: {
  /** Called when the link is sent or copied (Spannr links get marked as sent). */
  onDelivered?: () => void;
  token: string;
  /** Job the message is about (for the message log) */
  jobId?: string;
  /** Use this URL instead of a Spannr link built from the token */
  link?: string;
  customer?: Customer;
  message: string;
  subject: string;
  onDone: () => void;
  doneLabel?: string;
}) {
  const link = fullLink || shareLink(token);
  const navigate = useNavigate();
  const text = `${message.trim()}\n\n${link}`;
  const delivered = () => {
    if (fullLink) return onDelivered?.();
    void supabase.from('walkarounds').update({ delivered_at: new Date().toISOString() }).eq('token', token).is('delivered_at', null)
      .then(() => onDelivered?.());
  };
  return (
    <div className="card share-sent">
      <p style={{ marginTop: 0 }}>✓ Ready to send to {customer?.name || 'the customer'}:</p>
      <div className="msg-preview">
        <span className="small muted">The customer gets:</span>
        <p className="pre">{message.trim()}{'\n'}{link.replace(/^https?:\/\//, '')}</p>
      </div>
      <SendMessage customer={customer} jobId={jobId} text={text} subject={subject} onSent={delivered} />
      <button className="btn ghost small" style={{ marginTop: 8 }} onClick={() => navigator.clipboard?.writeText(link).then(() => { delivered(); alert('Link copied'); })}><Ico n={ClipboardList} />Copy link</button>
      {!fullLink && jobId && (
        <button className="btn block" style={{ marginTop: 8 }} onClick={() => { delivered(); navigate(`/v/${token}?back=${encodeURIComponent(`/jobs/${jobId}`)}`); }}>
          <Ico n={PenLine} />Customer's here – sign on this phone
        </button>
      )}
      <p className="muted small">You'll see when they open it and when they sign.</p>
      <button className="btn ghost block" onClick={onDone}>{doneLabel}</button>
    </div>
  );
}
