# The Bad Money Club: launch checklist

Last updated 2 Jan 2027. Plain-English status of everything needed to launch the app and charge for Plus.

## Decisions (2 Jan 2027)

- **Name: keep "The Bad Money Club".** No app with this name was found in searches, and the brand already has an Instagram account, a Gumroad store and an interest list. Before spending on marketing, run a trademark search on IP Australia's register (not checked yet).
- **Price: monthly A$5.99, or yearly A$49 (save 32%). No weekly plan.**
  - Gumroad memberships bill monthly, quarterly, every 6 months or yearly. There is no weekly option.
  - Gumroad's fixed fee per charge (about 50c, plus card processing of about 30c) would eat a weekly price.
  - Weekly billing also looks like a "subscription trap", which Australia's new unfair trading laws target from 1 July 2027.
  - Estimated take-home: about A$4.40 of each A$5.99 month, and about A$42 of each A$49 year. Fees are 10% + 50c plus card processing of 2.9% + 30c. Gumroad states some of these in USD, so check its fees page.
- **Promise only what's built: instant alerts.** The "Coming soon" card no longer mentions unlimited services or a Family plan.
- **Cancel anytime, online.** Gumroad lets members cancel from their receipt or library. Say so on the product page.
- **Competitors exist (Downdetector, ITRC's free breach alerts, Have I Been Pwned, Aura and similar).** None combines hacks, outages and scams for the services you use, in plain English, with no account. That combination is the pitch.

## Already live (free app)

- App at https://m999m99.github.io/bad-money-club/club/ (installs to the home screen, works offline).
- Data pipeline refreshes every 5 minutes (GitHub Actions, free).
- Logo, Terms of Use and Privacy Policy (drafts; see "Legal" below).
- Plus interest list on Gumroad (free, no product delivered).

## Built and switched OFF (ready for launch)

| Piece | What it does | Where |
|---|---|---|
| Plus switch | One file turns Plus on or off. While off, the app shows "Coming soon" exactly as today. | `club/config.js` |
| Plus unlock | Member pastes the Gumroad licence key from their receipt, and the app checks it with Gumroad. It re-checks weekly and removes Plus if the membership is cancelled or refunded. | `club/index.html` (Plus section) |
| Instant alerts backend | When a new incident mentions a service (Woolworths, Google, Queensland Health, and so on), one push goes to that service's alert channel on ntfy.sh, even when the app is closed. It's capped at 20 pushes per 5 minutes, and the first run sends nothing old. | `global-intel-monitor/scripts/service-alerts.ts` |
| Alert setup screen | Plus members see their services with a Copy button for each alert channel, plus 2-step ntfy instructions. | `club/index.html` |
| Privacy Policy | New section explaining the Gumroad licence check and ntfy. | `club/privacy.html` |

Tested on 1 Jan 2027 against that day's real data: 30 of 221 incidents would have alerted at least one service. The app showed no errors with Plus off or on (iPhone-sized browser, with Gumroad's reply simulated).

## What you need to do to launch Plus (in order)

1. **Create the Plus product on Gumroad.** Make it a Membership at A$5.99 monthly and A$49 yearly and turn on "Generate a unique license key per sale". Copy its product ID and page link. Cost: Gumroad takes a fee per sale (check Gumroad's current fees page).
2. **Choose a secret alert prefix**, a long random word such as `bmcplus-7k2q9x`.
3. **Fill in `club/config.js`** with the product link, product ID and prefix. Leave `plusLive: false` for now.
4. **Add the GitHub secret** `PLUS_TOPIC_PREFIX` (repo Settings → Secrets → Actions) with the same prefix. Alerts start on the next data refresh.
5. **Test it yourself:** buy Plus with a 100%-off Gumroad code, unlock it in the app, subscribe to one service in ntfy, and wait for an alert.
6. **Flip `plusLive` to `true`.** Plus is now live.

Claude can do steps 2 to 4 and 6 for you once step 1 exists.

## Known gaps and risks (decide before charging)

| Gap | Why it matters | Fix | Cost |
|---|---|---|---|
| **Google News feeds** (about 8 of the news feeds, including most Australian cyber coverage) | Google News terms restrict commercial reuse. Fine for a free app; risky once you charge. | Replace with official/licensed feeds, or drop them (you'd lose some Australian coverage). | Free to drop; licensed news APIs are paid |
| **Alert channels are not private** | Anyone who finds a channel name can subscribe for free. The paywall is "soft". | Paid ntfy account with access tokens, or your own server. | ntfy Pro reported at ~US$10–12/month (**unverified**) |
| **ntfy free limits** | The free tier reportedly allows about 250 messages a day (**unverified**). A busy day could hit it. | ntfy Pro before launch. | As above |
| **Licence check runs on the phone** | A technical person could fake Plus. | A small server check (e.g. Cloudflare Worker, free tier). | Free to low |
| **Gumroad check from the browser is untested** | I couldn't reach Gumroad from the build environment, so it's not proven whether Gumroad lets a web page call it directly (CORS). | Step 5's real test settles it. If blocked, add the small server above. | Free to low |
| **Plus promises** | Earlier posts mentioned "unlimited services" and a "Family plan". The free app already has unlimited services, and Family isn't built. | Only advertise instant alerts until Family exists. | — |
| **Legal** | Terms and Privacy are drafts, not lawyer-reviewed. | Have a Queensland lawyer review them before taking money. | Lawyer's fee |
| **Proper app-store apps** | Not needed: it installs from the browser. | Optional later. | Apple US$99/yr, Google US$25 one-off |
