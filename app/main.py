from __future__ import annotations

import asyncio
import hmac
import os
from contextlib import asynccontextmanager, suppress
from functools import lru_cache
from pathlib import Path
from typing import Literal

import httpx
from fastapi import FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException
from starlette.responses import FileResponse, JSONResponse, Response

from .agent import analyze_thread
from .api_docs import DESCRIPTION, HEALTH_EXAMPLE, TAGS, HealthReport
from .budget import work_budget
from .comment_selection import CandidatePage, candidates
from .community_ratings import CommunityVote, RatingLookup, RatingSummaries, RatingSummary, lookup_ratings, record_rating
from .editorial import (
    Editorial, FeedFilter, SavedComment, SavedFeed, SavedPost, saved_archive_comment, saved_archive_post,
    saved_editorial, saved_editorial_feed,
)
from .errors import MESSAGES, ServiceError
from .guesses import GuessConsensus, HarmGuess, RecordedGuess, guess_consensus, record_guess
from .harm import score_text, score_texts, summarize_levels
from .http_transport import last_transport
from .images import validate_images
from .models import (
    AnalyzeTextRequest, CommentCoverage, FeedPage, HarmScore, HARM_ORDINAL, PostItem,
    PostWithComments, RankedCommentsResponse, ScoreBatchItem, ScoreBatchRequest,
    ScoreBatchResponse, ScoreRequest, StatusID, ThreadBrief,
)
from .parse import html_to_text, parse_comment, parse_post
from .public import PublicBoundaryMiddleware, public_safe
from .review import review_item, saved_review
from .review_registry import ReviewRegistry, observed_input
from .review_queue import ReviewQueue, ReviewWorkers, ReviewIDs, ReviewBatchState
from .review_models import ItemReview, ReviewRequest
from .rankings import AuthorKey, CommenterProfile, RankedCommenters, Rankings, saved_commenter_profile, saved_rankings
from .ranking_snapshot import RankingSnapshot
from .second_analysis_store import AnalysisState, SecondAnalysisWorker, analysis_state
from .session import get_access_token, session_status
from .settings import get_settings, get_review_candidates, get_review_settings, get_openai_review_fallback
from .truth_client import Descendants, TruthClient, TruthClientError

_relay_client = httpx.AsyncClient


def _client() -> TruthClient:
    return TruthClient()


@lru_cache(maxsize=32)
def _account_id(acct: str, base: str) -> str:
    client = _client()
    try:
        return str(client.lookup_account(acct)["id"])
    finally:
        client.close()


async def _local(function, *args, **kwargs):
    with work_budget():
        return await run_in_threadpool(function, *args, **kwargs)


async def _relay(request: Request, *, body: dict | None = None, cron=False):
    cfg = get_settings()
    headers = {"accept": "application/json"}
    if cron:
        headers["authorization"] = "Bearer " + (os.environ.get("CRON_SECRET") or "").strip()
    # Routing and validation happen before this call. No client authentication,
    # cookies, cron headers, or forwarding headers are passed through.
    url = cfg.relay_base + request.url.path
    params = request.query_params.multi_items() if not cron else None
    try:
        with work_budget(cfg.relay_timeout):
            async with _relay_client(http2=False, timeout=cfg.relay_timeout, follow_redirects=False) as client:
                response = await client.request(request.method, url, params=params, headers=headers, json=body)
    except httpx.TimeoutException:
        raise ServiceError("relay_timeout") from None
    except httpx.HTTPError:
        raise ServiceError("relay_failed") from None
    try:
        data = response.json()
    except ValueError:
        raise ServiceError("relay_invalid_response") from None
    if response.status_code >= 300:
        detail = data.get("detail") if isinstance(data, dict) else None
        code = detail.get("code") if isinstance(detail, dict) else None
        if isinstance(code, str) and code in MESSAGES and MESSAGES[code][0] == response.status_code:
            raise ServiceError(code)
        if response.status_code == 404:
            raise ServiceError("post_not_found" if request.url.path.startswith("/posts/") else "not_found")
        raise ServiceError("relay_failed")
    if not isinstance(data, (list, dict)):
        raise ServiceError("relay_invalid_response")
    outgoing_headers = {}
    retry = response.headers.get("retry-after", "")
    if retry.isdecimal() and 0 <= int(retry) <= 3600:
        outgoing_headers["Retry-After"] = retry
    return JSONResponse(public_safe(data), status_code=response.status_code, headers=outgoing_headers)


def _posts(limit, max_id, include_raw, acct):
    client = _client()
    try:
        aid = _account_id(acct, get_settings().truth_base)
        return [parse_post(row, include_raw=include_raw) for row in client.account_statuses(aid, limit=limit, max_id=max_id)]
    except (ValidationError, KeyError, TypeError):
        raise TruthClientError("truth_invalid_response") from None
    finally:
        client.close()


def _feed(limit: int, max_id: str | None) -> FeedPage:
    client = _client()
    try:
        # Some upstream deployments return their default page size even when a
        # smaller limit is requested. Advance from the rows we actually consume.
        rows = client.account_statuses("107780257626128497", limit=limit, max_id=max_id)[:limit]
        posts = []
        for row in rows:
            account = row.get("account") or {}
            if row.get("reblog") or row.get("in_reply_to_id"):
                continue
            if str(account.get("id")) != "107780257626128497" and str(account.get("acct", "")).lower() != "realdonaldtrump":
                continue
            posts.append(parse_post(row))
        ReviewRegistry().observe([observed_input(post) for post in posts], posts)
        return FeedPage(posts=posts, next_cursor=str(rows[-1]["id"]) if len(rows) >= limit else None)
    except (ValidationError, KeyError, TypeError):
        error = TruthClientError("truth_invalid_response")
    except ServiceError as exc:
        if exc.code not in {"truth_failed", "truth_invalid_response", "session_unavailable", "session_unauthorized",
                            "deadline_exceeded"}:
            raise
        error = exc
    finally:
        client.close()

    saved = ReviewRegistry().cached_feed(limit, max_id)
    if saved.posts:
        return saved
    raise error from None


def _post_bundle(status_id, sort, max_pages, include_raw, min_harm, limit=None) -> PostWithComments:
    client = _client()
    try:
        post = parse_post(client.status(status_id), include_raw=include_raw)
        fetched = client.descendants(status_id, sort=sort, max_pages=max_pages, **({"limit_total": limit} if limit else {}))
        harms = score_texts([html_to_text(row["content"]) for row in fetched.rows])
        comments = [parse_comment(row, harm, include_raw=include_raw) for row, harm in zip(fetched.rows, harms) if harm.ordinal >= HARM_ORDINAL[min_harm]]
        comments.sort(key=lambda comment: (-comment.harm.ordinal, -comment.harm.score, comment.created_at or ""))
        return PostWithComments(
            post=post, comments=comments,
            comments_total=post.replies_count if post.replies_count is not None else len(fetched.rows),
            comments_fetched=len(fetched.rows), comments_returned=len(comments),
            comments_coverage=fetched.coverage,
            comments_auth_required=fetched.coverage.stop_reason == "auth_required",
            comments_error=fetched.error, harm_summary=summarize_levels([comment.harm for comment in comments]),
        )
    except (ValidationError, KeyError, TypeError):
        raise TruthClientError("truth_invalid_response") from None
    finally:
        client.close()


def _comments(status_id, sort, thread_sort, max_pages, include_raw, min_harm, limit=None):
    bundle = _post_bundle(status_id, thread_sort, max_pages, include_raw, min_harm, limit)
    comments = list(bundle.comments)
    if sort in {"harm_desc", "harm_asc"}:
        comments.sort(key=lambda comment: (comment.harm.ordinal, comment.harm.score), reverse=sort == "harm_desc")
    else:
        comments.sort(key=lambda comment: comment.created_at or "", reverse=sort == "newest")
    return RankedCommentsResponse(
        post_id=status_id, comments=comments, comments_total=bundle.comments_total,
        comments_fetched=bundle.comments_fetched, comments_returned=len(comments),
        comments_coverage=bundle.comments_coverage, comments_auth_required=bundle.comments_auth_required,
        comments_error=bundle.comments_error, sort=sort,
    )


def _comment_candidates(status_id: str) -> CandidatePage:
    client = _client()
    try:
        post = parse_post(client.status(status_id))
        fetched = client.descendants(status_id, sort="oldest", max_pages=20, limit_total=100)
        seen = set()
        rows = []
        for row in fetched.rows:
            if row["id"] not in seen:
                seen.add(row["id"])
                rows.append(parse_post(row))
            if len(rows) == 100:
                break
        selected = candidates(rows)
        ReviewRegistry().observe([observed_input(post)] + [observed_input(comment, post) for comment in selected], [post, *selected])
        return CandidatePage(post_id=status_id, comments=selected,
                             comments_total=post.replies_count if post.replies_count is not None else len(rows),
                             comments_fetched=len(rows), comments_returned=len(selected),
                             comments_skipped=len(rows) - len(selected), comments_coverage=fetched.coverage)
    except (ValidationError, KeyError, TypeError):
        raise TruthClientError("truth_invalid_response") from None
    finally:
        client.close()


def _batch(body: ScoreBatchRequest) -> ScoreBatchResponse:
    scores = score_texts(body.texts)
    items = [ScoreBatchItem(input_index=i, text=text, harm=score) for i, (text, score) in enumerate(zip(body.texts, scores))]
    items.sort(key=lambda item: (-item.harm.ordinal, -item.harm.score, item.input_index))
    engines = {score.engine for score in scores}
    engine = "mixed" if len(engines) > 1 else next(iter(engines), "heuristic")
    return ScoreBatchResponse(count=len(items), engine=engine, items=items)


def _brief(status_id, max_pages, max_comments, include_images, use_cache):
    client = _client()
    try:
        post = parse_post(client.status(status_id))
        fetched = client.descendants(status_id, sort="trending", max_pages=max_pages) if max_comments else Descendants(coverage=CommentCoverage(complete=False, stop_reason="not_requested"))
    except (ValidationError, KeyError, TypeError):
        raise TruthClientError("truth_invalid_response") from None
    finally:
        client.close()
    texts = [html_to_text(row["content"]) for row in fetched.rows]
    texts = [text for text in texts if text.strip()]
    images = []
    image_count = sum(media.type == "image" for media in post.media_attachments)
    if include_images:
        for media in post.media_attachments:
            if media.type != "image" or len(images) == 4:
                continue
            candidate = media.url or media.preview_url
            if not candidate:
                continue
            try:
                url = validate_images([candidate])[0]
            except ValueError:
                continue
            if url not in images:
                images.append(url)
    result = analyze_thread(
        post_text=post.content_text, comments=texts[:max_comments], image_urls=images,
        post_meta=f"id={post.id} acct={post.account.acct or ''} created={post.created_at or ''} replies={post.replies_count}",
        use_cache=use_cache,
    )
    result.input_coverage = result.input_coverage.model_copy(update={
        "comments_available": len(texts), "comments_complete": fetched.coverage.complete,
        "comments_error_code": fetched.error, "comments_stop_reason": fetched.coverage.stop_reason,
        "images_available": image_count, "images_omitted": image_count - len(images),
        "images_enabled": include_images, "attachments_available": len(post.media_attachments),
        "attachments_omitted": len(post.media_attachments) - len(images),
    })
    return result


def _authenticate_cron(request: Request) -> None:
    expected = (os.environ.get("CRON_SECRET") or "").strip()
    if not expected:
        raise ServiceError("not_found")
    auth = request.headers.get("authorization", "")
    provided = auth.split(" ", 1)[1].strip() if auth.lower().startswith("bearer ") else request.headers.get("x-cron-secret", "").strip()
    if not provided or not hmac.compare_digest(provided.encode(), expected.encode()):
        raise ServiceError("unauthorized")


def create_app() -> FastAPI:
    cfg = get_settings()
    reader_path = os.environ.get("TRUTH_READER_DIR")
    reader = Path(reader_path).resolve() if reader_path and not cfg.relay_base else None
    hall = RankingSnapshot(lambda: _local(saved_rankings))

    critic = SecondAnalysisWorker()

    @asynccontextmanager
    async def lifespan(app):
        workers = ReviewWorkers()
        if not get_settings().relay_base:
            critic.start()
            workers.start()
        warmer = asyncio.create_task(hall.maintain()) if reader else None
        try:
            yield
        finally:
            if warmer:
                warmer.cancel()
                with suppress(asyncio.CancelledError):
                    await warmer
            workers.stop()
            critic.stop()

    app = FastAPI(title="TruthSorta API", version="0.5.0", lifespan=lifespan,
                  description=DESCRIPTION, openapi_tags=TAGS)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request, exc):
        error = ServiceError("invalid_request")
        payload = error.payload()
        payload["detail"]["fields"] = [{"location": list(e["loc"]), "type": e["type"]} for e in exc.errors()[:10]]
        return JSONResponse(payload, status_code=422)

    @app.exception_handler(HTTPException)
    async def http_error(request, exc):
        code = "not_found" if exc.status_code == 404 else "invalid_request"
        return JSONResponse(ServiceError(code).payload(), status_code=exc.status_code)

    @app.get("/health", tags=["Service"], response_model=HealthReport,
             responses={200: {"content": {"application/json": {"example": HEALTH_EXAMPLE}}}})
    async def health(request: Request):
        if get_settings().relay_base:
            return await _relay(request)
        settings = get_settings()
        reviews = get_review_settings()
        vision = get_review_settings(vision=True)
        status = session_status()
        paid = get_openai_review_fallback()
        return {"ok": True, "acct": settings.truth_acct,
                "comments_auth_configured": status["credentials_configured"] or status["session_cached"],
                "agent_configured": settings.configured, "agent_scoring": settings.scoring and settings.configured,
                "agent": {"provider": settings.provider, "model": settings.model},
                "reviews": {"provider": reviews.provider, "model": reviews.model if reviews.provider != "agent" else settings.model,
                            "configured": bool(reviews.api_key) if reviews.provider != "agent" else settings.configured,
                            "search": "independent_web" if reviews.provider != "agent" else "provider_grounding",
                            "human_factcheck_configured": bool(reviews.factcheck_key), "paid_fallback": bool(paid),
                            "paid_fallback_model": paid.model if paid else None,
                            "vision_model": vision.model, "vision_configured": bool(vision.api_key) if vision.provider != "agent" else settings.configured,
                            "vision_services": [{"provider": cfg.provider, "model": cfg.model}
                                                for cfg in get_review_candidates(vision=True)],
                            "batch_size": 8, "background_processing": True},
                "cache": {"backend": "sqlite", "retention": "no_expiry", "persistent_path_configured": True},
                "session": status, "transport": last_transport()}

    @app.get("/feed", response_model=FeedPage, tags=["Posts and comments"])
    async def reader_feed(request: Request, limit: int = Query(10, ge=1, le=40), max_id: StatusID | None = None):
        if get_settings().relay_base:
            return await _relay(request)
        return await _local(_feed, limit, max_id)

    @app.get("/rankings", response_model=Rankings, tags=["Rankings and statistics"])
    async def rankings(request: Request, refresh: bool = False):
        if get_settings().relay_base:
            return await _relay(request)
        return await hall.read(refresh=refresh)

    @app.get("/rankings/commenters", response_model=RankedCommenters, tags=["Rankings and statistics"])
    async def ranked_commenters(request: Request, cursor: str = Query(pattern=r"^[0-9a-f]{64}$")):
        if get_settings().relay_base:
            return await _relay(request)
        return Response(await hall.commenter_page(cursor), media_type="application/json")

    @app.get("/editorial", response_model=Editorial, tags=["Rankings and statistics"])
    async def editorial(request: Request):
        if get_settings().relay_base:
            return await _relay(request)
        return await _local(saved_editorial)

    @app.get("/editorial/feed", response_model=SavedFeed, tags=["Feed and saved reviews"],
             summary="Search the reviewed archive")
    async def editorial_feed(request: Request, filter: FeedFilter = "claims",
                             limit: int = Query(10, ge=1, le=20), max_id: StatusID | None = None,
                             cursor: StatusID | None = None,
                             q: str = Query("", max_length=300, description="Original or transcribed post wording"),
                             media: bool = Query(False, description="Only return posts with attachments"),
                             scored: bool = Query(False, description="Require evidence for a numerical harm score, including zero")):
        if max_id and cursor and max_id != cursor:
            raise ServiceError("invalid_request")
        if get_settings().relay_base:
            return await _relay(request)
        return await _local(saved_editorial_feed, filter, limit, max_id or cursor, q=q, media=media, scored=scored)

    @app.get("/editorial/commenters/{author_key}", response_model=CommenterProfile,
             tags=["Feed and saved reviews"], summary="Read an account's reviewed harmful replies")
    async def commenter_profile(request: Request, author_key: AuthorKey, limit: int = Query(20, ge=1, le=20),
                                cursor: StatusID | None = None):
        if get_settings().relay_base:
            return await _relay(request)
        return await _local(saved_commenter_profile, author_key, limit, cursor)

    @app.get("/editorial/posts/{post_id}", response_model=SavedPost, tags=["Feed and saved reviews"])
    async def archive_post(request: Request, post_id: StatusID):
        if get_settings().relay_base:
            return await _relay(request)
        return await _local(saved_archive_post, post_id)

    @app.get("/editorial/posts/{post_id}/comments/{comment_id}", response_model=SavedComment,
             tags=["Feed and saved reviews"], summary="Read a saved reply in its thread")
    async def archive_comment(request: Request, post_id: StatusID, comment_id: StatusID):
        if get_settings().relay_base:
            return await _relay(request)
        return await _local(saved_archive_comment, post_id, comment_id)

    async def second_reading(request, response, post_id, comment_id=None):
        if get_settings().relay_base:
            result = await _relay(request)
            result.headers["Cache-Control"] = "no-store"
            return result
        submit = request.method == "POST"
        result = await _local(analysis_state, post_id, comment_id, submit=submit)
        response.headers["Cache-Control"] = "no-store"
        if result.status == "processing":
            if submit:
                critic.wake.set()
                response.status_code = 202
            response.headers["Retry-After"] = str(result.retry_after_seconds)
        return result

    @app.get("/editorial/posts/{post_id}/second-analysis", response_model=AnalysisState,
             tags=["Feed and saved reviews"], summary="Read a post's saved second analysis")
    @app.post("/editorial/posts/{post_id}/second-analysis", response_model=AnalysisState,
              tags=["Feed and saved reviews"], summary="Prepare a post's second analysis", responses={202: {"model": AnalysisState}})
    async def post_second_analysis(request: Request, response: Response, post_id: StatusID):
        return await second_reading(request, response, post_id)

    @app.get("/editorial/posts/{post_id}/comments/{comment_id}/second-analysis", response_model=AnalysisState,
             tags=["Feed and saved reviews"], summary="Read a reply's saved second analysis")
    @app.post("/editorial/posts/{post_id}/comments/{comment_id}/second-analysis", response_model=AnalysisState,
              tags=["Feed and saved reviews"], summary="Prepare a reply's second analysis", responses={202: {"model": AnalysisState}})
    async def comment_second_analysis(request: Request, response: Response, post_id: StatusID, comment_id: StatusID):
        return await second_reading(request, response, post_id, comment_id)

    @app.post("/community/ratings/lookup", response_model=RatingSummaries, tags=["Community harm ratings"],
              summary="Read community counts and an optional browser's current ratings")
    async def read_community_ratings(request: Request, response: Response, body: RatingLookup):
        if get_settings().relay_base:
            relayed = await _relay(request, body=body.model_dump(mode="json", exclude_none=True))
            relayed.headers["Cache-Control"] = "no-store"
            return relayed
        response.headers["Cache-Control"] = "no-store"
        return await _local(lookup_ratings, body)

    @app.post("/community/ratings/{item_id}", response_model=RatingSummary, tags=["Community harm ratings"],
              summary="Set a browser's harm rating on a published post or reply")
    async def submit_community_rating(request: Request, response: Response, item_id: StatusID, body: CommunityVote):
        if get_settings().relay_base:
            relayed = await _relay(request, body=body.model_dump(mode="json"))
            relayed.headers["Cache-Control"] = "no-store"
            return relayed
        response.headers["Cache-Control"] = "no-store"
        return await _local(record_rating, item_id, body)

    @app.get("/editorial/posts/{post_id}/guesses", response_model=GuessConsensus, tags=["Legacy predictions"], deprecated=True)
    async def read_harm_guesses(request: Request, response: Response, post_id: StatusID):
        if get_settings().relay_base:
            relayed = await _relay(request)
            relayed.headers["Cache-Control"] = "no-store"
            return relayed
        response.headers["Cache-Control"] = "no-store"
        return await _local(guess_consensus, post_id)

    @app.post("/editorial/posts/{post_id}/guesses", response_model=RecordedGuess, tags=["Legacy predictions"], deprecated=True)
    async def submit_harm_guess(request: Request, response: Response, post_id: StatusID, guess: HarmGuess):
        if get_settings().relay_base:
            relayed = await _relay(request, body=guess.model_dump(mode="json"))
            relayed.headers["Cache-Control"] = "no-store"
            return relayed
        response.headers["Cache-Control"] = "no-store"
        return await _local(record_guess, post_id, guess)

    @app.get("/posts", response_model=list[PostItem], tags=["Posts and comments"])
    async def list_posts(request: Request, limit: int = Query(20, ge=1, le=40),
                         max_id: StatusID | None = None, include_raw: bool = False,
                         acct: str = Query(cfg.truth_acct, min_length=1, max_length=100)):
        if get_settings().relay_base:
            return await _relay(request)
        return await _local(_posts, limit, max_id, include_raw, acct)

    @app.get("/posts/{status_id}", response_model=PostWithComments, tags=["Posts and comments"])
    async def get_post(request: Request, status_id: StatusID,
                       sort: Literal["trending", "oldest", "newest"] = "trending",
                       max_pages: int = Query(5, ge=1, le=20), include_raw: bool = False,
                       min_harm: Literal["none", "low", "medium", "high", "critical"] = "none"):
        if get_settings().relay_base:
            return await _relay(request)
        return await _local(_post_bundle, status_id, sort, max_pages, include_raw, min_harm)

    @app.get("/posts/{status_id}/comments", response_model=RankedCommentsResponse, tags=["Posts and comments"])
    async def comments(request: Request, status_id: StatusID,
                       sort: Literal["harm_desc", "harm_asc", "newest", "oldest"] = "harm_desc",
                       thread_sort: Literal["trending", "oldest", "newest"] = "trending",
                       limit: int | None = Query(None, ge=1, le=100),
                       max_pages: int = Query(5, ge=1, le=20), include_raw: bool = False,
                       min_harm: Literal["none", "low", "medium", "high", "critical"] = "none"):
        if get_settings().relay_base:
            return await _relay(request)
        return await _local(_comments, status_id, sort, thread_sort, max_pages, include_raw, min_harm, limit)

    @app.post("/score", response_model=HarmScore, tags=["Analysis"])
    async def score_one(request: Request, body: ScoreRequest):
        if get_settings().relay_base:
            return await _relay(request, body=body.model_dump())
        return await _local(score_text, body.text)

    @app.get("/posts/{status_id}/review-candidates", response_model=CandidatePage, tags=["Posts and comments"])
    async def review_candidates(request: Request, status_id: StatusID):
        if get_settings().relay_base:
            return await _relay(request)
        return await _local(_comment_candidates, status_id)

    @app.post("/score/batch", response_model=ScoreBatchResponse, tags=["Analysis"])
    async def score_batch(request: Request, body: ScoreBatchRequest):
        if get_settings().relay_base:
            return await _relay(request, body=body.model_dump())
        return await _local(_batch, body)

    @app.post("/review", response_model=ItemReview, tags=["Analysis"])
    async def review(request: Request, body: ReviewRequest):
        if get_settings().relay_base:
            return await _relay(request, body=body.model_dump())
        return await _local(review_item, body)

    @app.get("/reviews/{item_id}", response_model=ItemReview, tags=["Feed and saved reviews"])
    async def read_saved_review(request: Request, item_id: StatusID):
        if get_settings().relay_base:
            return await _relay(request)
        return await _local(saved_review, item_id)

    @app.post("/reviews/batch", response_model=ReviewBatchState, tags=["Analysis"])
    async def submit_reviews(request: Request, body: ReviewIDs):
        if get_settings().relay_base:
            return await _relay(request, body=body.model_dump())
        return await _local(lambda: ReviewQueue().snapshot(body.item_ids, submit=True))

    @app.post("/reviews/lookup", response_model=ReviewBatchState, tags=["Feed and saved reviews"])
    async def lookup_reviews(request: Request, body: ReviewIDs):
        if get_settings().relay_base:
            return await _relay(request, body=body.model_dump())
        return await _local(lambda: ReviewQueue().snapshot(body.item_ids))

    @app.post("/analyze", response_model=ThreadBrief, tags=["Analysis"])
    async def analyze(request: Request, body: AnalyzeTextRequest):
        if get_settings().relay_base:
            return await _relay(request, body=body.model_dump())
        return await _local(analyze_thread, **body.model_dump())

    @app.get("/posts/{status_id}/brief", response_model=ThreadBrief, tags=["Analysis"])
    async def brief(request: Request, status_id: StatusID,
                    max_pages: int = Query(2, ge=1, le=5), max_comments: int = Query(10, ge=0, le=40),
                    include_images: bool = True, use_cache: bool = True):
        if get_settings().relay_base:
            return await _relay(request)
        return await _local(_brief, status_id, max_pages, max_comments, include_images, use_cache)

    @app.get("/internal/resignin", operation_id="resignin_get", tags=["Maintenance"])
    @app.post("/internal/resignin", operation_id="resignin_post", tags=["Maintenance"])
    async def resignin(request: Request):
        _authenticate_cron(request)
        if get_settings().relay_base:
            return await _relay(request, cron=True)
        await _local(get_access_token, force_refresh=True)
        return {"ok": True, "session": session_status()}

    @app.get("/", tags=["Service"])
    async def root():
        if reader:
            return FileResponse(reader / "index.html", media_type="text/html", headers={"Cache-Control": "no-cache"})
        return {"service": "truth-trump-feed", "docs": "/docs", "health": "/health", "posts": "/posts", "brief": "/posts/{id}/brief", "analyze": "POST /analyze"}

    if reader:
        for folder in ("assets", "brand"):
            app.mount(f"/{folder}", StaticFiles(directory=reader / folder), name=f"reader-{folder}")

    app.add_middleware(PublicBoundaryMiddleware)
    app.add_middleware(CORSMiddleware, allow_origins=list(cfg.cors_origins), allow_credentials=False,
                       allow_methods=["GET", "POST", "OPTIONS", "HEAD"], allow_headers=["*"],
                       expose_headers=["Retry-After"], max_age=86400)
    return app


app = create_app()
