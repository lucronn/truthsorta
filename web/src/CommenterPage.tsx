import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUpRight, CornerUpLeft, LoaderCircle } from 'lucide-react';
import { APIError, fetchCommenterProfile, reviewKey, reviews } from './api';
import { reviewedCommentHarm, routineReply } from './commentFilter';
import { Avatar, Verified } from './PostContent';
import { accountHandle, type ReviewTarget } from './readerLinks';
import { Comment } from './ReviewCard';
import type { CommenterProfile, Post, ReviewEntry } from './types';
import './commenter.css';

function ProfileHeader({account, total}: Pick<CommenterProfile, 'account' | 'total'>) {
  const handle = accountHandle(account);
  const display = account.display_name?.trim();
  const hasName = display && display.replace(/^@/, '').toLowerCase() !== handle.toLowerCase();
  return <header className="commenter-header">
    <Avatar account={account} />
    <div>
      <h2>{hasName ? display : handle ? '@' + handle : 'Unknown account'}{account.verified && <Verified />}</h2>
      <p>
        <span>{total.toLocaleString()} flagged {total === 1 ? 'reply' : 'replies'}</span>
        {handle && <a href={`https://truthsocial.com/@${encodeURIComponent(handle)}`} target="_blank" rel="noreferrer"
          aria-label={`@${handle} on Truth Social`}>{hasName ? '@' + handle : 'Truth Social'}<ArrowUpRight size={14} aria-hidden="true" /></a>}
      </p>
    </div>
  </header>;
}

export function CommenterPage({authorKey, entries, onOpen}: {
  authorKey: string; entries: Map<string, ReviewEntry>;
  onOpen: (item: Post, parent: Post, target: ReviewTarget) => void;
}) {
  const [profile, setProfile] = useState<CommenterProfile>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<'empty' | 'failed'>();
  const mounted = useRef(false);
  const pending = useRef(false);
  const pages = useRef(0);
  const restorePages = useRef(history.state?.readerProfilePages || 1);

  async function load(cursor?: string) {
    if (pending.current) return;
    pending.current = true;
    setLoading(true);
    setError(undefined);
    try {
      const page = await fetchCommenterProfile(authorKey, cursor);
      if (!mounted.current) return;
      const items = new Map(profile?.items.map(row => [row.item.id, row]));
      for (const row of page.items) {
        reviews.seed(row.item, row.parent, row.review);
        items.set(row.item.id, row);
      }
      pages.current++;
      setProfile({...page, items: [...items.values()]});
      history.replaceState({...history.state, readerProfilePages: pages.current}, '');
    } catch (cause) {
      if (mounted.current) setError(!cursor && cause instanceof APIError && cause.status === 404 ? 'empty' : 'failed');
    } finally {
      pending.current = false;
      if (mounted.current) setLoading(false);
    }
  }
  useEffect(() => {
    mounted.current = true;
    void load();
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (profile?.next_cursor && pages.current < restorePages.current) void load(profile.next_cursor);
  }, [profile]);

  const cursor = profile?.next_cursor ?? undefined;
  const replies = (profile?.items ?? []).filter(({item, parent}) =>
    !routineReply(item) && reviewedCommentHarm(item, entries.get(reviewKey(item, parent)))?.score);
  return <section className="commenter-page" aria-label="Flagged replies">
    {profile && <ProfileHeader account={profile.account} total={profile.total} />}
    {replies.map(({item, parent}) => <Comment key={item.id} item={item} parent={parent} entry={entries.get(reviewKey(item, parent))}
      onOpen={target => onOpen(item, parent, target)}>
      <a className="commenter-parent" href={'#post-' + parent.id} aria-label="Parent post" title="Parent post">
        <CornerUpLeft size={16} aria-hidden="true" /><span>Parent post</span>
      </a>
    </Comment>)}
    {loading && <div className="thread-loading" role="status"><LoaderCircle aria-hidden="true" size={18} className="spin" />Loading replies…</div>}
    {error === 'failed' && <div className="thread-error" role="alert">
      Replies couldn’t be loaded.<button className="text-button" onClick={() => load(cursor)}>Try again</button>
    </div>}
    {!loading && error !== 'failed' && !replies.length && !cursor && <div className="empty-feed">
      <h2 role="status">No flagged replies on file</h2>
      <a className="secondary-button" href="#hall-of-claims?tab=commenters">Browse commenters</a>
    </div>}
    {cursor && !error && !loading && <button className="load-more" onClick={() => load(cursor)}>
      <ArrowDown size={17} aria-hidden="true" />Load more replies
    </button>}
  </section>;
}
