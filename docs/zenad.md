# ZenAd in Business Messaging

The app uses the [ZenAd decision engine](https://github.com/jwoerner42/ZenAd/tree/8871919f9b872faca82eaca0bde1a9c0576c4c6d/packages/decision-engine) inside NestJS. Source and attribution are in [the vendored modules](../backend/src/advertising/zenad/README.md). Advertisers use their existing login. The portal and inventory storage are specific to this app. The P2P product catalogue and trades stay separate.

## Start and verify

1. Use the NestJS backend and set the web app's API_URL and the mobile server address as for P2P. Install the locked backend dependencies with npm ci. The built-in JSON demo API does not run the advertising service.
2. With DB_SYNC disabled, existing ZenAd installations need only [zenad-phase1.sql](../backend/sql/zenad-phase1.sql) before starting the updated API. For a fresh installation apply [zenad.sql](../backend/sql/zenad.sql) once. It creates six tables and their indexes. Development schema sync creates the same tables when enabled. Do not use upstream demo initialization SQL here.
3. Restart the backend and web app. Open **P2P → Ads Manager** on web or mobile. In the app, tap the megaphone next to **My Products** in the bottom bar. Any signed-in user can choose **New campaign**. The first submission creates an advertiser account from their profile if needed.
4. Enter a bid per 1,000 unique viewers, a public HTTPS media URL and a destination URL. Preview the media to capture dimensions and duration. Use an unrestricted audience for the first test. Choose **Submit for admin review**. Every new, edited or duplicated set requires approval in Ads Manager → Review. Approved ads become eligible at the scheduled start, subject to budget, stock and billing.
5. Sign in as a different account on the selected surface. An advertiser cannot generate spend on their own ad. Check the campaign report after refreshing. At $5 per 1,000 unique viewers, ten displays to one account and one click give ten impressions, one unique viewer, one charged view, 10% CTR and $0.005 total spend.
6. Pause or end a campaign from the dashboard. End is permanent. Rejected campaigns require a new submission. Download the CSV on the web or share the CSV text from mobile.

## Phase 1 test checklist

Use an isolated test database with statement billing and two test accounts. The following rates are examples only.

1. As an admin, open **Preferences & pricing**. Save a USD benchmark of 10 and an INR rate of 80. Refresh to confirm both persist. Ordinary users should have no pricing settings.
2. Create a **Sales** campaign. Name its first set, preview an image and choose **Keep this ad and add another**. Add a second creative, preview it and select Market. Check that the benchmark shows $6 per 1,000 people. Set a $1 daily budget and a $0.01 lifetime limit. Submit for review, approve and verify both ads under **View creative**.
3. Open Market with a different account. One confirmed first view costs $0.006. Another paid view would exceed $0.01, so this set stops delivering. A click adds no charge.
4. Choose **+ Ad set**. Give it a new name and select All chats. Use INR with a ₹400 manual bid and ₹80 daily budget. Verify the $5 bid and $1 daily limit. Open chats using the previous viewer. Check that this set has no second charge for the same account.
5. Pause the first set and choose **Edit set**. Change the campaign name and limit. Verify that previous spend remains and the set returns to pending review. Approve it as an admin.
6. Choose **Duplicate campaign**. For eligible sets, expect separate copies pending review with zero spend. Check dates and budgets before approval. For flagged campaigns use **Copy to new campaign** on an individual set and submit for review.
7. Repeat on mobile. Check that preferences and campaigns match the web dashboard.

The first set holds the campaign name and objective. Objectives label the goal only. Budgets, schedules, reviews and controls apply per set. Each product promotion uses one product per set. External ads support up to ten creatives per set. The account ledger and CSV use USD. INR inputs convert at the admin rate when saved. Each paid view rounds down to a whole USD micro. There is no live exchange-rate or Meta feed.

## Delivery rules

Choose one or more placements under **Where should your ad appear?** Use **Select all** to include all three. All chats includes the main list and banners above personal, group, shop, order and support conversations. Community Announcements has its own placement. The ad request contains only the placement, device class and any opted-in market topics. It excludes messages, contacts and chat identifiers. Opening P2P Market can show an immediately dismissible full-screen ad. An unavailable ad service or empty result leaves the host screen usable.

Within a set, selected placements share one daily budget, frequency limit and review decision. Each confirmed display counts once. The same person seeing the ad in two places adds two impressions and one unique viewer. The dashboard and CSV list the placements together. Existing campaigns retain their original placement.

Opening P2P Market requests one eligible ad. For product promotions the same offer stays visible as a Sponsored listing after dismissal. The default sort moves the matching product to the top. Filters still apply and explicit sort orders are preserved. The full-screen offer and listing share a single impression and click ticket. An ad set's per-user limit applies across placements over a rolling 24 hours. Zero allows unlimited repeats.

### Promote a P2P product

1. On web or mobile open **P2P → My Products**. Choose **Promote** on a live sell listing with stock and a cover photo. Use **Edit listing** to add a missing photo.
2. **Promote** opens the campaign form and creates the seller's account automatically. Repeat visits preserve the business name, balance and campaigns. Legacy pending accounts are enabled automatically. Existing administrative rejections remain in effect.
3. Check the cover, price and **View product** destination. Choose placements, daily budget, bid per 1,000 unique viewers, dates and optional audience. Choose **Submit for admin review**. Approve it in the admin queue. The default placement for product ads is P2P Market.
4. A different signed-in buyer can tap the sponsored photo or **View product** to open the listing's P2P checkout. The buyer still confirms the order.

The server checks seller ownership, public visibility, order limits and available plans. It takes the cover and checkout target from the listing. The campaign JSON stores the submitted public product details, so the existing database tables need no new columns. Private delivery content and credentials stay out of the ad. The server skips delivery and new impression charges while the offer is unavailable or differs from the submitted version. Promote the changed offer again.

### Suspicious ads

The server checks the campaign or product title, interest keywords and external URLs using ZenAd categories, selected scam phrases and common link shorteners. Set additional comma-separated phrases and domains in `ZENAD_REVIEW_TERMS` and `ZENAD_REVIEW_DOMAINS`. Explicitly banned terms, blocked domains and invalid media remain submission errors. These rules cannot inspect the contents of images, videos or linked pages.

Try a campaign named “Guaranteed profit” in the test environment. It should show **Pending review** with no delivery or spend. In **Ads Manager → Review**, an administrator can inspect the flag reasons, creative and destination and choose **Approve** or **Reject**. Existing campaigns awaiting approval from before the update stay on hold until reviewed.

ZenAd applies targeting, availability, pacing and frequency limits first. Among eligible campaigns with the highest priority, it skips the one this viewer saw most recently when another is available. It then prefers the fewest confirmed views by this account in the last 24 hours. Bid and creative weight break ties. For example, two eligible campaigns with equal priority and bids of $10 and $5 start with the $10 ad for a new viewer and alternate on confirmed displays. Chats and P2P share this history across devices. A zero frequency limit allows repeats. ZenAd paces the daily budget on UTC. Spend is stored as integer millionths of a US dollar.

The NestJS adapter bills the first confirmed view by each signed-in account per campaign at the bid divided by 1,000. Under the campaign row lock, it checks the full impression history for that campaign and viewer. Further displays across chats, placements, days and devices have zero cost. Starting a new campaign creates a separate billing scope. Each signed display receipt records at most one impression and one free click. CTR uses all impressions.

The dashboard and CSV count unique accounts as reach and positive-cost impressions as charged views. Existing spend and wallet entries are preserved. Accounts reached before this change already qualify for free repeats. Keep impression history for the full life of any campaign that can still serve or resume.

Country and interest preferences are optional. Unknown countries are eligible only for campaigns with no country restriction. Interest matching requires an opt-in in **Ad preferences**. A viewer can enter topics such as entertainment and music. Only the latest broad matching P2P topic is held in memory on the device for up to 30 minutes. Search text, private messages and purchase history are excluded. Changing the preferences to off clears stored interests. Marketers see aggregate results.

## Payments and deployment

- **Statement mode** is the default. Active campaigns can serve without a prepaid balance. The dashboard and CSV record USD charges for manual settlement. No automatic payments occur.
- To require prepaid credits, set ZENAD_BILLING to stripe and configure all three server settings in [backend/.env.example](../backend/.env.example). Use Stripe test credentials first. Configure a signed checkout.session.completed webhook at /api/v1/advertising/stripe on the backend. It accepts a paid USD ad-credit Checkout session once. Never expose the secret keys in Expo or Next.js public variables.
- The return page is /p2p/advertising at the configured web origin. The payment provider's signed webhook credits the balance. Returning from the browser alone grants no credit. Refresh the dashboard after payment. The minimum top-up is $5.
- The portal uses external media. Review domains, creatives and the applicable mobile payment and interstitial rules before a public release. Automated checks validate declared media metadata and configured terms and domains. They do not scan the actual image or video content. Third-party hosting can change media after approval.
- Production deployments should configure a strong JWT_SECRET and an appropriate retention policy for per-account impression records. A signed receipt prevents duplicate charges from retries. It does not detect all fraudulent traffic.

## Tests

In backend, run npm run build followed by node --test test/advertising.test.mjs. Set ADS_TEST_DATABASE_URL to a disposable PostgreSQL database at 127.0.0.1 to include the database and signed webhook test. It uses an isolated random schema. No Stripe network call is made. Run npm run typecheck and npm run lint in mobile. At the web project root run node node_modules/typescript/bin/tsc --noEmit.

This integration covers first-party campaigns. The standalone ZenAd demo portal, external exchange integrations, publisher payouts, and its infrastructure stack are not installed.

## Phase 2 audience test

Existing ZenAd databases with schema sync off use [zenad-phase2.sql](../backend/sql/zenad-phase2.sql) once after Phase 1. The fresh install script includes both phases.

1. On the viewer account, open Ads Manager → Ad preferences. Turn on personalization. Use test values IN, Maharashtra, Mumbai, Hindi, age 27, interests music and category electronics. For an approximate town centre use 19.08 and 72.88. Save and refresh. Only use details the viewer agrees to share.
2. As a different advertiser, choose New campaign → Audience & frequency. Enter IN, Mumbai, Hindi, ages 25–35, music and electronics. Set a 10 km radius around the same point. Leave device and OS unrestricted for the first check.
3. Estimate audience. The estimate groups active accounts by tens and excludes the advertiser. Small audiences display Under 10 even for zero matches. Device, OS, recent topics, schedules and bid competition are evaluated at delivery. The budget projection is a separate maximum.
4. Save as Mumbai test. Clear filters, reload the saved audience and check each field. Editing or deleting a saved template leaves published sets unchanged. Cancel here for a test without delivery.
5. For a delivery test use an isolated account and a small lifetime limit. Publishing on a live database may generate charges. Open Market as the viewer. Other eligible campaigns can rotate. Verify the chosen ad set in Ads Manager after refreshing.
6. Pause and edit the set. Exclude Mumbai, resume and reopen Market. This set should no longer serve. Remove the exclusion and test a different OS and a radius centred well outside Mumbai. Change one condition per test.
7. Turn off personalization and save. Optional profile fields and interests should clear. Country remains separate. Confirm the viewer no longer matches the city-specific set. End the test set.

Location and age are self-reported. Positive filters require matching data. Exclusions apply to known values. A missing profile can still see broad campaigns. Filters are case-insensitive, with exact matches within lists. Coordinates use decimal degrees and viewer locations are rounded to two decimal places.

## Phase 2B automatic audience preferences

On an existing Phase 2 database with schema sync off, apply [zenad-phase2b.sql](../backend/sql/zenad-phase2b.sql). Rebuild installed native clients for Expo Location. Use HTTPS or localhost for browser location permission.

1. From P2P Profile choose **Ad privacy & interests**. On a test account enable personalization and automatic matching. Save. Existing accounts start with automatic matching off.
2. Leave manual fields empty to try detection. Browser or device language and public IP location are resolved on the server. Localhost, private addresses and some proxies cannot provide a city. No untrusted forwarded IP headers are used. To test a radius, choose **Use my location once**, approve foreground access, review the rounded coordinates and save. Enter a city manually for city matching if detection is unavailable. Coordinates alone do not determine a city.
3. Open Market, wait for loading to finish and search for laptop. Wait two seconds. Reopen the privacy page. On an account with no previous signals expect electronics 3. Product views and category selections add 2, searches 3 and completed purchases 10. Repeat non-purchase signals for a topic within 15 seconds are ignored. Scores halve weekly and expire after 30 days without activity. The supported categories are electronics, music, entertainment and fashion. Scores of at least 1 qualify for matching. Auction priority and price remain unchanged.
4. In an isolated delivery test, choose electronics as an interest on an advertiser account. Check **Why this ad?** on the selected offer from the viewer account. Other eligible campaigns can rotate.
5. Select **Clear advertising activity** and refresh. This removes scores, leaving manual preferences unchanged. Switch automatic matching off and save to erase detection data and stop new scoring. Disable personalization entirely to clear optional profile fields and recent interests. Country remains a separate setting.

This product includes GeoLite2 data created by MaxMind, available from https://www.maxmind.com. The local geoip-lite package provides an offline snapshot. Location is approximate and may become stale. See the package LICENSE for attribution and data terms.

## Phase 2B first login and contextual ads

A signed-in account without an ad preferences record gets a choice between general ads and personalized offers. A saved choice persists across devices. Existing preference rows are respected. Decide later skips the prompt until the provider mounts again. The app remains available if the ad service cannot respond.

To test, sign in with an unused account and choose general ads. For a separate advertiser, use a Market ad with only the electronics interest or category and a valid budget and schedule. Searching for laptop or selecting Electronics can show an inline sponsored placement. Change to fashion and confirm the electronics-only match disappears. Only the locally classified topic is sent for contextual matching. It does not persist in a general viewer's interests or carry over to chats. Normal impression and billing records still apply. Verify the preference after signing out and back in. Test personalized offers with a different unused account. Manage choices in P2P Profile → Ad privacy & interests.

## Phase 2C marketplace recommendations

Existing installations use backend/sql/zenad-phase2c.sql once after Phase 2B. The script can be rerun. The existing PostgreSQL database and app servers handle scoring. No external recommendation service is used.

### Phone test

1. Reload Expo. Use Rahul as buyer and a different account as seller. In Ad Privacy & Interests enable personalized ads and automatic marketplace matching. Save. If you want a clean test account, Clear advertising activity also removes hidden ad preferences.
2. Open Market. Search Laptop and wait a second. Open a matching listing and keep it visible for 31 seconds. Check interest scores after returning to privacy settings. Search adds 3, opening adds 2 and time on screen adds 4 at 10 seconds and another 2 at 30 seconds. Existing scores, visible cards and decay can affect the total.
3. Reopen Market with an empty search. Check For you, Similar and Recently viewed. Try Shoes and Books on separate visits. All shows ordinary inventory. Discover favors unseen items outside scored categories. Often bought uses categories from completed purchases. Trending needs three distinct buyers completing orders for a listing in seven days.
4. Use an eligible active ad from another account. Open the three-dot menu. Check Why this ad and Show similar products for categorized ads. Hide suppresses the campaign group. Not interested also mutes the category for seven days with automatic matching. Report records a report and hides the group. Reset clears learned history and hidden groups. Owner previews do not send billing events.
5. With automatic matching enabled, close a full-screen image ad within 2.5 seconds without interacting. Reopen Market. That group should be suppressed for 30 minutes. Three impressions of a campaign in a day trigger a 15-minute break after the latest view. Advertiser caps still apply.
6. Disable personalization and save. Reopen Market. No learned feed tabs should appear. Current search context can still match ads. No ad is guaranteed when targeting, spending limits, rotation or available inventory prevent delivery.

Ranking uses interest (35%), recency (25%), quality (15%), bid (15%) and freshness (10%) within existing eligibility, priority and rotation rules. Scores halve every seven days and expire after 30 days without activity. Cart adds 7, completed purchase adds 10, a verified click adds 5, quick dismissal subtracts 1 and Not interested subtracts 10. No purchase is needed to test general browsing.

## Phase 3 · Marketplace conversions and returning shoppers

For upgrades after Phase 2C, run backend/sql/zenad-phase3.sql before deploying the new backend. The script is additive. Existing impressions have no product snapshot or click time and are excluded from attribution. No external tracking pixel, paid service, background worker or change to reach billing is required.

### Phone test without payment

The development launcher backend/scripts/phase2c-phone.cjs uses a separate loopback PostgreSQL instance and test store. The standard production entry point does not load it. Test controls stay outside customer settings.

1. Reload Expo. In Market → Profile → Ad privacy & interests, check that personalized ads and automatic matching are enabled and saved.
2. In Market, search for Laptop or Shoes. Open a sponsored test product using View product. Leave the checkout page without creating an order.
3. From backend run `node scripts/phase2c-phone.cjs --check` to verify a simulated checkout, duplicate prevention, attribution and post-purchase suppression with a separate test profile.
4. For an advertiser, open Promote on a marketplace product. Select an objective. Under Audience & frequency inspect Shopper audience. In Ads Manager, open Conversion report under a product ad set or export the CSV. The test store has its own isolated reports. Do not submit a live campaign just to test the simulator.

### How to interpret reports

Only automatic matching participants contribute conversion events. Product views are deduplicated in 30-minute UTC buckets. Enquiries use buyer-initiated shop or order messages without their content. Checkout counts creation of a valid marketplace order. Sales use the server's completed order amount in INR, including releases after appeals. Cancelled orders and payment claims are not purchases. Marketing callbacks run after commit and failures are logged independently of checkout. No automatic historical backfill or retry service is installed.

The latest eligible click within seven days wins over the latest impression within one day. Match buyer, seller and exact product, except a shop-level enquiry can match the seller's most recent eligible ad. Purchases ignore touches after order creation. Click conversion is click-attributed purchases divided by clicks. Cost per purchase uses total USD spend and all attributed purchases. ROAS divides INR revenue by spend converted using the campaign INR rate or configured USD conversion rate. Undefined ratios show a dash.

A returning audience is an additional filter. Product views qualify for seven days and product clicks for fourteen. An unconverted cart qualifies after one hour and expires after 30 days. Removing the item or starting checkout ends that cart signal. Prior enquiries and buyers are seller-specific for 30 days. Recent purchases suppress that specific product and may boost eligible complementary categories. Clearing activity or disabling automatic matching detaches buyer history while preserving aggregate reports.

Objective ranking uses reach for Awareness, click performance for Traffic, interactions for Engagement, enquiries for Messages and Leads, and weighted checkout, cart and purchase counts for Sales. This is rule-based optimization. It operates within eligibility, budget, priority, rotation and frequency rules. External websites and app installs do not report conversions.

## Phase 4 · Predictive recommendations

The NestJS service learns from the existing Phase 3 PostgreSQL records. No additional schema, installed packages, external API, scheduled task or payment is required. The API caches aggregate statistics in memory and refreshes them on the first relevant request after an hour. An opt-out or activity reset invalidates that process's cache. The next startup rebuilds it. If the learning query fails, standard ranking continues and a later request retries after a minute.

Only shoppers with personalization and automatic matching enabled participate. The lookback is 30 days. Each source cohort requires 20 distinct shoppers. Links between products and seller category signals need five supporters. Lookalike compares the shopper's decayed category scores with the seller's recent purchase mix using cosine similarity. A score vector length of at least 3 and similarity of 0.45 qualify. Customers who purchased from the seller in that period are excluded. Campaign targeting, frequency rules, budget and availability still apply. Lookalike-only campaigns wait when the cohort is too small.

The intent signal uses smoothed seven-day purchase rates after a view, cart or checkout. Only stages with a full seven days of observation enter training. These are estimates from groups and must not be presented as validated individual probabilities. Item-based filtering ranks other products purchased by people who viewed or purchased the seed item. Buy next uses the next distinct purchased item in time order. The ad rank blends 80% existing ranking with 20% predictions where evidence exists. Sales emphasizes attributed purchases and other objectives use clicks in the prediction component. Existing objective weights remain in the base ranking.

### Test with the local store

1. In Expo sign in as Rahul. Check automatic matching under Market → Profile → Ad privacy & interests. Reload Market and clear search filters between tests.
2. Open Laptop Air · Test 01. Go back and open Shoppers also bought. Expect Antivirus · Test 16 if still available and unmuted.
3. The sandbox check verifies Laptop Air → Antivirus. After a simulated Coffee purchase, Buy next can show Microwave while the history is active.
4. Recommendation tabs appear only when the server returns candidates. The test launcher uses 24 synthetic profiles in phase2c_phone. They have no live purchases or billed impressions. Repeated simulation of one receipt does not add a second purchase.
5. As an advertiser, inspect Promote → Audience & frequency → Shopper audience → Lookalike. No live campaign needs to be submitted for this check. Synthetic profiles do not qualify real sellers.
6. Switching automatic matching off clears learned history and removes the personalized tabs. Use this check last. Existing ordinary listings and contextual ads can still appear.

To validate independently, run the advertising tests with ADS_TEST_DATABASE_URL pointing at an isolated local PostgreSQL instance. From backend, node scripts/phase2c-phone.cjs --check exercises the test store against the existing local sandbox. Synthetic cases check behavior, not real campaign performance.

## Phase 5 · Optional delivery optimization

Upgrade existing databases with backend/sql/zenad-phase5.sql before deploying. The only new column is a nullable creative ID on impressions. Existing campaigns remain manual. No scheduler, external optimizer or new paid service is needed.

### Try the preview without spending

Run `node scripts/phase2c-phone.cjs --check` from backend with the isolated database running. These examples use the backend calculations with synthetic data and no auction or wallet charge.

| Example | Normal | Weak |
| --- | --- | --- |
| Target return | 4× | 4× |
| Return at ₹85 per USD | 8× | 1× |
| Shared $30 allocation | A $20, B $10 | A $0, B $30 |
| Protection | A running | A held |
| Creative preference | Image A | Image B |

The timing example favors evening traffic, so less than half the daily allocation opens by noon UTC. The displayed bid is indicative. A held ad cannot win. The preview models a new day with no prior daily spend.

### Advertiser configuration

In Ads Manager open a campaign draft and expand Budget & schedule. Select Optimize delivery. Product campaigns can target purchases, enquiries, CPA and ROAS. For external links use reach or clicks. A configured INR rate is required for ROAS. The selected pricing option including any benchmark discount sets the maximum for automatic bids. Bid adjustments use existing ranking and recent outcomes and never raise this ceiling. Signed receipts identify the selected creative and quoted charge. Repeat reach in a campaign stays free.

Set a shared daily limit on the first ad set to allocate funds across the group. Each set retains its own daily and lifetime limits. Automatic allocation uses bounded performance weights. Paused sets receive no new allocation and their previous spend still counts. Very small allocations may be unable to cover even one unique viewer. Confirmed spend is rechecked under campaign and advertiser locks. Daily limits reset at midnight UTC.

Multi-creative delivery uses smoothed click rates after 30 impressions per creative and keeps a positive exploration weight. Timing adjusts cumulative pacing after 200 impressions, using UTC hourly click rates and a five-point pacing allowance. Otherwise ordinary pacing applies. Performance goals use a rolling 30-day window and require 100 impressions and positive spend. After 500 impressions with spend, optional protection holds delivery for zero goal results or performance below half the target efficiency. Reach has no performance hold. Ads Manager shows the current plan and wallet notices. A hold is evaluated on requests and can lift as the window changes. To override, pause the set, edit protection and resume. Publishing real campaigns can incur charges. The preview never publishes a campaign.

## Phase 6 — traffic protection

Apply backend/sql/zenad-phase6.sql before deploying the backend. Update both clients together. Older clients omit the visibility evidence and their impressions will be rejected. No worker or paid service is required.

* Web and Expo sample foreground visibility at 150 ms intervals. At least half the placement must be visible for 1 second for an image or 2 seconds for video. Backgrounding, visibility loss, or a sampling gap over 550 ms resets the timer. This measures placement visibility, not playback or human attention. The API checks signed ticket age and the reported duration. Client measurements are not tamper-proof.
* The account limits are 60 decisions, 30 views and 10 clicks per minute. Same-campaign refreshes within two seconds are excluded. Duplicate clicks do not increase CTR. Twelve accounts on one network in a minute raise a review signal only. The network value is a keyed daily digest. Decision rows older than five minutes are pruned on subsequent requests.
* Three distinct pending reporters hold the ad for review. Rules screen text and URLs without fetching destinations or classifying image pixels.
* Ads Manager → Campaigns → Traffic review is admin-only. Review the latest 100 verified receipts or pending cases. Confirming an invalid view archives its receipt, removes the view and related click from live statistics, clears linked conversion attribution and restores only prepaid charges. Existing learned preferences are not reconstructed. Historical receipts without a funding marker are excluded. Closing a case alone does not refund a charge.
* Advertisers can request a spending review and see aggregate exclusions and corrections. Rahul's phone fixtures use a separate local database. Test advertiser/admin workflows with accounts and campaigns on the same database. Never reverse a genuine charge as a test.

## Phase 6B — local media review

Run python scripts/setup-ad-media.py in backend with Python 3.12 on a new host. Set AD_MEDIA_PYTHON to the interpreter path. The installer downloads the Xenova CLIP ViT-B/32 quantized models and tokenizer and CPU dependencies into backend/.media-local. This directory is excluded from Git. Rebuild label embeddings with python scripts/ad-media.py build after changing prompts. No schema change or persistent worker is needed.

On submission and edit, the server reads marketplace photos from the database and retrieves external media from public IPv4 HTTPS destinations without redirects. The remote host sees the request. Classification runs locally. Limits include 20 MiB, 16 megapixels for stills, 16 samples for animations, and one sample per second up to 60 seconds for MP4/WebM. Missing, busy, invalid or timed-out scans require review. Existing campaigns are not rescanned. A remote URL can change after inspection.

Every submission requires approval. CLIP compares ordinary product and graphic labels with adult, violent and personal imagery labels. A sensitive category within 0.012 cosine similarity of the strongest score produces a warning. A total score spread below 0.012 produces a manual inspection notice instead. Run python test/ad-media-scores.py to check label routing. These are uncalibrated triage signals. A model cannot establish consent. Short events between frames, audio, cropped or ambiguous content may be missed. Reviewers should check consent separately. Do not submit real private material for tests.

1. Open a pending ad in Ads Manager → Review. Select View creative or Advertiser preview. Media stays hidden until an admin chooses Reveal for inspection.
2. On a disposable test campaign use the sponsored menu → Report private media or missing consent. One signed complaint holds the ad. Check Traffic review and the ad queue in the same database. A review decision closes its pending reports.
3. Two rejected campaigns with enabled creatives flag the advertiser for human review. Future submissions are held. Disabled admin fixtures do not count. No automatic account suspension.
4. Run node --test test/ad-media.test.mjs after building. Safe generated image and video test decoding and local inference. The isolated advertising tests simulate positive classifications and test decisions. They do not measure real-world precision or recall.
