# LNC Automotive Services website

The public website for lncautomotiveservices.com.au, replacing the old Squarespace site.
Plain HTML and CSS: no build step. Hosted on Netlify (free plan).

- `index.html`: home page
- `contact-us/index.html`: contact form (Netlify Forms; submissions are emailed to the business)
- `thank-you/index.html`: shown after the form is sent
- `_redirects`: `/book` is where every "Book" button goes. Point it at the Spannr booking page
  (`https://app.spannr.au/book/<link>`) once online booking is switched on in Spannr.
- `images/`: photos from the old site, resized

Live on Netlify as `lnc-automotive-services` (https://lnc-automotive-services.netlify.app).
Form messages are emailed to the business address. To publish changes, deploy this folder to that site.
