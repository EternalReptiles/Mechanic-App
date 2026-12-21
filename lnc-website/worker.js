// LNC Automotive Services website.
// Static pages come from ./site. This worker only handles the contact form (POST /api/contact):
// it emails each message to the business through Resend, then sends the visitor to /thank-you/.

const TO = 'info@lncautomotiveservices.com.au';
const FIELDS = [
  ['name', 'Name'], ['phone', 'Phone'], ['email', 'Email'], ['suburb', 'Suburb'],
  ['vehicle', 'Vehicle'], ['services', 'Services'], ['when', 'When'], ['message', 'Message'],
];

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clip = (s, n) => String(s ?? '').trim().slice(0, n);

function errorPage(msg, status) {
  const html = `<!DOCTYPE html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Message not sent | LNC Automotive Services</title><meta name="robots" content="noindex"><link rel="stylesheet" href="/style.css"></head>
<body><main class="section"><div class="wrap" style="max-width:680px;text-align:center">
<span class="eyebrow">Message not sent</span><h1>Sorry, that didn't go through.</h1>
<p style="color:var(--muted);font-size:1.1rem">${esc(msg)} You can call us on <a href="tel:+61483136393">0483 136 393</a> or email <a href="mailto:${TO}">${TO}</a>.</p>
<div class="hero-actions" style="justify-content:center"><a class="btn btn-primary" href="/contact-us/">Back to the form</a></div>
</div></main></body></html>`;
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

async function contact(request, env) {
  let form;
  try { form = await request.formData(); } catch { return errorPage('The form could not be read.', 400); }
  const thanks = Response.redirect(new URL('/thank-you/', request.url).toString(), 303);
  if (clip(form.get('company'), 200)) return thanks; // spam trap: real visitors never fill this in

  const data = {};
  for (const [key] of FIELDS) {
    data[key] = key === 'services'
      ? form.getAll('services').map((v) => clip(v, 40)).filter(Boolean).join(', ')
      : clip(form.get(key), key === 'message' ? 4000 : 200);
  }
  if (!data.name || !data.phone || !data.email) return errorPage('Please fill in your name, phone and email.', 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return errorPage('That email address doesn\'t look right.', 400);

  const rows = FIELDS.filter(([k]) => data[k]).map(([k, label]) =>
    `<tr><td style="padding:6px 12px 6px 0;color:#6b6475;vertical-align:top"><b>${label}</b></td><td style="padding:6px 0;white-space:pre-wrap">${esc(data[k])}</td></tr>`).join('');
  const text = FIELDS.filter(([k]) => data[k]).map(([k, label]) => `${label}: ${data[k]}`).join('\n');

  let res;
  try {
    res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [TO],
      reply_to: data.email,
      subject: `Website enquiry from ${data.name}`,
      html: `<p>New message from the website contact form. Reply to this email to answer ${esc(data.name)}.</p><table>${rows}</table>`,
      text: `New message from the website contact form.\n\n${text}`,
    }),
  });
  } catch (err) {
    console.log('Resend unreachable', String(err));
    return errorPage('Our email system had a problem.', 502);
  }
  if (!res.ok) {
    console.log('Resend error', res.status, await res.text());
    return errorPage('Our email system had a problem.', 502);
  }
  return thanks;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/contact') {
      if (request.method !== 'POST') return Response.redirect(new URL('/contact-us/', request.url).toString(), 303);
      return contact(request, env);
    }
    return env.ASSETS.fetch(request);
  },
};
