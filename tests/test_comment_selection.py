import pytest
from fastapi.testclient import TestClient
from app import main
from app.comment_selection import candidates, routine_reply
from app.models import AccountBrief, PostItem
from app.truth_client import Descendants
from test_api import FakeTruth


@pytest.mark.parametrize("text", ["thank you sir", "THANK YOU, SIR!!!", "MAGA", "#MAGA 🇺🇸", "Thanks 🙏", "❤️", "", "  ", "Amen.", "Thank you Mr. President", "Good morning!", "Congratulations", "God bless you sir"])
def test_routine_whole_messages(text):
    assert routine_reply(text)
    assert not routine_reply(text, has_media=True)


@pytest.mark.parametrize("text", ["MAGA, kill them", "Thank you sir for exposing the Jewish cabal", "1488", "88", "(((journalist)))", "They are vermin", "Remove them", "🔥", "MAGA 卐", "I disagree with this policy", "a" * 2000])
def test_no_blanket_short_text_or_prefix_filter(text):
    assert not routine_reply(text)


def test_candidate_route_never_scores_and_preserves_retrieval_counts(monkeypatch):
    upstream = FakeTruth()
    upstream.descendants = lambda *a, **kw: Descendants(rows=[
        {"id": "2", "content": "thank you sir"}, {"id": "3", "content": "MAGA"},
        {"id": "4", "content": "An actual claim with context"},
        {"id": "5", "content": "MAGA", "media_attachments": [{"type": "image", "url": "https://example.org/a.png"}]},
    ])
    monkeypatch.setattr(main, "_client", lambda: upstream)
    monkeypatch.setattr(main, "score_texts", lambda *a, **kw: pytest.fail("Candidate route must not score"))
    data = TestClient(main.create_app()).get('/posts/1/review-candidates').json()
    assert data['comments_fetched'] == 4 and data['comments_skipped'] == 2
    assert [c['id'] for c in data['comments']] == ['4', '5']
    assert all('harm' not in c for c in data['comments'])


def test_repetition_is_bounded_and_requires_distinct_accounts():
    rows = [PostItem(id=str(i), content_text="Repeated substantive targeting statement", content_html="", account=AccountBrief(acct=f"user{i}")) for i in range(12)]
    selected = candidates(rows)
    assert len(selected[0].related_comments) == 6
    assert all(c.id != '0' for c in selected[0].related_comments)
    for row in rows:
        row.account.acct = 'same-user'
    assert all(not c.related_comments for c in candidates(rows))


def test_candidate_route_caps_before_filtering_and_keeps_partial_coverage(monkeypatch):
    from app.models import CommentCoverage
    calls = []
    upstream = FakeTruth()
    def fetched(*a, **kw):
        calls.append(kw)
        return Descendants(rows=[{'id':str(i), 'content':'MAGA' if i < 99 else 'Threatening statement'} for i in range(120)],
                           coverage=CommentCoverage(complete=False, stop_reason='upstream_error', error_code='truth_failed'))
    upstream.descendants = fetched
    monkeypatch.setattr(main, '_client', lambda: upstream)
    data = TestClient(main.create_app()).get('/posts/1/review-candidates').json()
    assert calls == [{'sort':'oldest', 'max_pages':20, 'limit_total':100}]
    assert data['comments_fetched'] == 100 and data['comments_skipped'] == 99
    assert [c['id'] for c in data['comments']] == ['99']
    assert data['comments_coverage']['error_code'] == 'truth_failed'
