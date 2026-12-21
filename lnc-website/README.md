# LNC Automotive Services website

The public website for lncautomotiveservices.com.au, replacing the old Squarespace site.
Plain HTML and CSS with no build step, hosted free as a Cloudflare Worker (`lnc-website`).
The files in `site/` are stored in Workers KV (`lnc-website-site`) and served by `worker.js`.

- `site/`: the pages and images
  - `index.html` home, `contact-us/` contact form, `thank-you/`, `404.html`
  - `_redirects`: `/book` is where every "Book" button goes. Point it at the Spannr booking page
    (`https://app.spannr.au/book/<link>`) once online booking is switched on in Spannr.
- `worker.js`: handles the contact form (`POST /api/contact`) and emails each message to
  info@lncautomotiveservices.com.au through Resend, with Reply-To set to the customer.
- `wrangler.jsonc`: Cloudflare settings. Secrets: `RESEND_API_KEY`, `EMAIL_FROM`.

Publish changes from this folder with
`CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node deploy.mjs`,
which uploads `site/` and deploys the worker.
