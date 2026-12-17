"""Public failures use fixed messages, never upstream response bodies."""

MESSAGES = {
    "configuration_error": (503, "Server configuration is invalid."),
    "agent_unconfigured": (503, "Analysis provider is not configured."),
    "agent_failed": (502, "Analysis provider request failed."),
    "agent_timeout": (504, "Analysis provider timed out."),
    "agent_invalid_response": (502, "Analysis provider returned an invalid result."),
    "agent_refused": (502, "Analysis provider could not complete this request."),
    "cache_unavailable": (503, "Result cache is unavailable. Retry later."),
    "cache_invalid": (503, "Stored result could not be read safely."),
    "cache_busy": (503, "This result is being computed. Retry shortly."),
    "cached_review_missing": (409, "No compatible saved evidence is available to regrade. No new analysis was performed."),
    "review_item_unknown": (404, "This item has not been observed in the feed. Reload the feed first."),
    "review_item_mismatch": (409, "The submitted content does not match the observed item."),
    "review_content_changed": (409, "This item's content changed. An explicit source recheck is required."),
    "rankings_changed": (409, "Rankings changed. Refresh the list to continue."),
    "review_quota_exhausted": (429, "The free review allowance is exhausted. Saved assessments remain available."),
    "review_rate_limited": (429, "The free review provider is rate limited. Saved assessments remain available."),
    "review_openai_quota_exhausted": (429, "OpenAI review allowance is exhausted. Saved assessments remain available."),
    "review_openai_rate_limited": (429, "OpenAI review is rate limited. Saved assessments remain available."),
    "review_provider_ineligible": (503, "The configured free services cannot review this complete input. No partial assessment was saved."),
    "evidence_unavailable": (503, "Independent source retrieval is unavailable. No verified factual verdict was produced."),
    "deadline_exceeded": (504, "Request work budget was exhausted."),
    "truth_failed": (502, "Truth upstream request failed."),
    "truth_invalid_response": (502, "Truth returned an invalid response."),
    "post_not_found": (404, "Post not found."),
    "comment_not_found": (404, "No published reply found for this post."),
    "session_unavailable": (502, "Truth session is unavailable."),
    "session_unauthorized": (502, "Truth session was rejected after refresh."),
    "relay_failed": (502, "Feed relay is unavailable."),
    "relay_invalid_response": (502, "Feed relay returned an invalid response."),
    "relay_timeout": (504, "Feed relay timed out."),
    "body_too_large": (413, "Request body exceeds 4 MiB."),
    "invalid_request": (422, "Request validation failed."),
    "not_found": (404, "Not found."),
    "unauthorized": (401, "Unauthorized."),
    "internal_error": (500, "The request could not be completed."),
}


class ServiceError(RuntimeError):
    def __init__(self, code: str):
        self.code = code if code in MESSAGES else "internal_error"
        self.status, message = MESSAGES[self.code]
        super().__init__(message)

    def payload(self) -> dict:
        return {"detail": {"code": self.code, "message": str(self)}}


class CacheError(ServiceError):
    def __init__(self, code: str = "cache_unavailable"):
        super().__init__(code)
