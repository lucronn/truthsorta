# TruthSorta

TruthSorta is an independent, read-only client for this API, with a Truth Social inspired layout and its own purple/teal wordmark and asterisk icon. Interface copy uses descriptive labels and connected explanations, with the TruthSorta name providing the humor. Original posts, quotations, and saved review findings are preserved. It shows Trump's original posts and a filtered view of the earliest 100 available comments per opened thread. Routine acknowledgments and slogans are skipped before any model work. Other comments are reviewed in full and appear only when a completed review identifies harm. Reviews persist in the relay's database; the client runs at most two concurrent review requests.

## Run locally

On this Mac, start both services from the project root:

```bash
python3 scripts/preview.py start
```

Open http://127.0.0.1:5173. macOS launchd keeps the API and frontend alive after the launching command ends and restarts them if they exit. The matching API listens on `127.0.0.1:18787`; the existing `8787` service is left alone. Run `python3 scripts/preview.py status`, `restart`, or `stop` to manage only these preview services. Restart after backend code changes; frontend edits reload automatically.

Configuration and logs stay in ignored `data/preview/`; credentials continue to load only from the server's existing `.env`. These jobs are local to the current macOS login session, so run `start` again after logout or reboot. Nothing is installed for automatic login startup or deployed publicly. Repeated `start` calls reuse the existing jobs; an unrelated listener on either required port causes a clear failure instead of being stopped.

For manual startup (keep both terminals running, and stop the managed preview first):

Start the API from the project root using the existing private `.env`:

```bash
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 18787
```

In another terminal, from `web/`:

```bash
bun install --frozen-lockfile
API_PROXY_TARGET=http://127.0.0.1:18787 bun run dev
```

Open http://127.0.0.1:5173. Vite proxies `/api` to the local API during development. A production build uses the API at the same origin by default. `API_PROXY_TARGET` can change that target. `VITE_API_BASE_URL` can select a separately hosted public API at build time. No provider or Truth credentials belong in frontend environment variables. The `/feed`, `/review`, and `/posts/{id}/review-candidates` routes must exist on the selected API; an older production API will show an explicit failure rather than sample content.

## Reader and archive

Home defaults to scored posts with checkable claims. Claims, Reviewed and High
Harm search the reviewed archive, including original wording and saved screenshot
transcripts. Claims includes checkable assertions in captions and attributed
image text. Explicit searches and Reviewed also include completed assessments
without a numerical harm score. The result count covers the posts shown. Home keeps its query,
filter and media selection in the URL. At desktop widths, review
notes sit beside the post. A media-only card with a completed zero score and
no claim, identified finding, or teaching uses one badge to open the review.

Each reviewed post or reply lets readers rate its harm in one tap. The choices
are None, Low, Moderate and High. High includes the most severe harm. The four
counts and the total reflect one current rating per browser and item. Choosing
another level moves that rating. The feed, bookmarks, threads, Hall of Claims
and archive show the same counts and the browser’s current choice.

The reader creates a random local identifier on the first vote. The relay stores
an item-specific digest. Clearing browser storage starts a new identity.
Earlier five-level predictions keep their separate history. Editorial scores
and evidence remain visible while readers rate. Share as image exports the
complete wording, source and available review findings from post and comment
cards. Short cards download as a PNG. Longer cards share as
numbered portrait PNGs in reading order, with a single ZIP download when the
browser cannot share files directly.

Weekly recap leads with the latest reporting week and its data-through date.
Weekly mean harm uses posts with numerical scores. The archive median links to
the middle scored post, or the two middle posts for an even-sized sample.
Other metrics link to up to three representative contributing posts where available.
Themes count posts. Frequently mentioned political terms and names cover eight
weeks of archived text, including posts awaiting review. The recap shows
mentions and distinct posts, groups known singular and plural forms, and skips
links, handles and common function words. Hall of Claims tags filter entries within the
selected ranking. Previously on TruthSorta links exact recurring saved
assertions, explicit negations, and closely related wording to earlier archive entries. These features
reuse saved evidence and do not queue a review.

Vision reviews can save selectable transcripts of social-media screenshots
beneath the original image. They keep the screenshot speaker separate from the
sharing account and mark uncertain text. A clean match in one transcript can
open the saved claim and sources. Older reviews keep their saved scores and
can acquire a transcript through an explicit source recheck.

## Hall of Claims and Christian teaching

The Hall of Claims displays the top 20 qualifying saved entries in each
existing category. Existing `#top20` links open the same lists.
Feed, thread, saved, archive and ranked cards show the full original post or
comment as body text, with the author and available harm score at the top. A separate Review notes footer shows the
identified targets, fact-check counts, and one linked World English Bible
Classic quotation when available.
The satirical judgment describes the reviewed words. A high or critical
content-harm finding paired with a teaching conflict earns “Judgment: HELL.”
Readers can expand the ranking context and open the full review for the
remaining comparisons and sources.

The Christian teaching comparison pairs item evidence with selected New
Testament verses and explains the connection. Each relevant observation
shows language that aligns with a teaching or puts it in tension. Where an
item contains both, the label is mixed. The comparison uses explicit text
cues and identified saved findings and derives its verdict separately from
the harm and factuality scores. Previously saved items reuse their existing
review evidence. Truthfulness comparisons require a material public claim
with a cited contradiction. Identified findings and explicit wording
distinguish direct contempt, blanket blame, gratitude, and acts of care.

## Checks

```bash
bun run build
bun run test
```

Browser tests intercept API requests with clearly labeled fixtures, exercise desktop/mobile interactions, and save screenshots to ignored `test-results/`. They do not call Truth or model services. `PLAYWRIGHT_CHROMIUM_EXECUTABLE` can select an installed Chromium binary. Otherwise install the matching browser with `bunx playwright install chromium`.

## Behavior

- **Top 20** (`/#top20`) reads saved rankings of sourced factuality risk, combined post harm, and unique commenters with their highest-harm comment. Direct visits and ranking refreshes make no inference or feed requests. Usernames, public profile pictures where available, complete expandable text, score meters and review links appear together. Coverage and ordering are explained in the view; fewer than twenty matches are shown honestly. See [ranking methodology](../docs/rankings.md).
- Reviews lead with a takeaway and claim counts. `CLAIM:` contains a relevant verbatim passage; a paraphrased assertion and the evidence assessment have separate labels. Local passage alignment handles wording variations and adjacent context, preserves negation, and rejects ambiguous matches or missing numeric anchors. Unmatched assertions stay labeled paraphrases with a button opening the shared original text instead of repeating the entire post. Preceding context for pronoun-led claims expands on demand. Image interpretations are not presented as verified quotes. The original item and score math expand on demand; claim/source details remain accessible on desktop and mobile without new processing.
- Feed posts, bookmarks, ranked posts and comments highlight reviewed passages by harm/factuality family, with graded tint and an expandable color key. Hover opens a passage preview; click, Enter, Space or tap opens only that passage’s findings, verdicts and citations. Links stay clickable, long posts still expand, and Escape/close restores focus. Harm tint inherits the saved item’s content-harm level; individual sentence scores are not available. Unverified claims and possible findings remain explicitly uncertain. See [passage highlights](../docs/passage-highlights.md) for mapping and limitations. These controls reuse saved reviews without additional API calls.
- Score explanations, calculations, harm findings, limitations, fact-check reasoning and ranking reasons start collapsed. The score, verdict, short takeaway, original claim passages, citation links and evidence-gap notice remain visible. “Score breakdown” opens the explanation directly. Disclosure controls use keyboard/touch and make no API requests; reopening a review restores its concise defaults. Hover previews omit calculation paragraphs, and longer feed briefs show two lines with the full text in the review.

- Home shows completed scored posts, including zero scores. Incoming posts are queued in the background, and an earlier saved score stays visible during a recheck.
- Bookmarks have their own search and media selection. This browser stores the original post and the latest completed review that fits on the device. When the service is unavailable, Bookmarks displays the saved record and provides a retry.
- Opening a thread retrieves the first 100 chronological comments through the unscored candidate API. Whole-message routine replies without attachments are skipped, using the shared catalog in `app/comment_policy.json`. Identified harmful comments appear highest harm first, with 10 visible initially; “Show more” reveals additional harmful matches. Counts disclose retrieval, exclusions, completion and failures. Unavailable reviews can be retried without displaying them as harm findings.
- Hover a meter for a preview. Click, tap, or press Enter for the full explanation and cited sources. Escape closes dialogs and restores focus.
- Review dialogs show the full original post in one scrolling body. Long text grows naturally instead of being clipped into a small nested scroll box; the close and recheck controls remain visible on desktop, mobile, and short screens.
- The meter uses the `impact-v4` grading policy. Cited disputes start at 20 points and mixed claims at 10. Public stakes, matched passages, and linked harm can add points. Minor errors are capped at five points. Successive distinct cited claims count at half the preceding weight. An eligible presidential post receives a separate 50% authority/potential-reach adjustment on identified risk. The original source check and citations are reused; actual audience size is unknown. Details expose all components, claim weights, evidence gaps, the grading date and any cap. The combined score has a single 100-point limit. The Critical band starts at 70 on the combined score. The detail view shows direct-content harm separately. These are product weights, not calibrated probabilities.
- Unverified claims receive no falsehood penalty. Unverified claims or partial coverage produce an evidence-gap notice. Zero identified points with an evidence gap displays “Risk unresolved” instead of a green/minimal score.
- “Regrade saved score” in a review recalculates that item from its cached evidence. Missing saved evidence leaves the previous result visible with an unavailable notice. “Recheck sources” requests fresh analysis.
- A pending/failed fact check labels the meter “Content only.” Failed rechecks retain the previous complete score, evidence, and matching breakdown together with a failure notice. Saved contextual-harm-v2 reviews persist without routine expiry and supply the evidence for impact-v4.
- Completed reviews show their original check date. “Recheck sources” explicitly requests fresh work; ordinary navigation reuses saved results. Failed reviews have a retry control and never imply zero harm.
- Contextual findings show exact passages or image evidence, targets, interpretation, certainty, citations, campaign scope and material limitations. Coded hate and dog-whistle interpretations require context; duplicate text alone is not proof of coordination, and falsehood alone is not deceptive intent.
- Full text, supplied parent/repetition context and images participate in one combined harm/source review. Video/audio are displayed when supported but are not analyzed as images. Unsupported or failed assessments remain explicit.
- The UI identifies itself as an independent reader. It does not implement authentication or post/like/follow actions.

The reader uses an independent wordmark and icon. Inter is supplied by `@fontsource/inter`, and UI icons use Lucide.

No deployment occurs from build/test commands. Publish the frontend and matching API only during an explicitly requested rollout, preserving server credentials and cached data.
# Free review behavior

The reader first checks `GET /reviews/{item_id}`. Only missing results are submitted
to `/review`, with the item's own ID and its root post ID. A cache outage does not
trigger new inference. Completed reviews retain their original model/check date;
provider changes do not reprocess the feed. Exact evidence passages are expandable
under each checked claim when the backend supplies matched quotations.

Home summarizes pending and unavailable work in its coverage line. Saved scores
stay visible during rechecks. When OpenAI overflow is enabled on the API, it
takes eligible work after free capacity runs out and respects OpenAI cooldowns.
“Regrade saved score” uses saved evidence; “Recheck sources” explicitly spends
new provider quota. Backend configuration is documented in `../docs/reviews.md`.

### Capturing a ranked card

The Hall of Claims uses a compact article that can be captured directly. Leave
the full-item disclosure collapsed and select `#ranked-item-<item-id>` in the
browser's element inspector. The compact card distinguishes the Scripture
paraphrase from the saved review's application. Open **Read the review &
sources** for each comparison and citation.
