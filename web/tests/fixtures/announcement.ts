import { posts, review } from '../fixtures';

export const announcement = {
  ...posts[0], id: '117752493091325753', created_at: '2026-12-08T20:07:33Z',
  content_text: 'I am hereby declaring his violent and vicious attack to be an Act of Terrorism, and that the number of people killed will be, from this point forth, 14.',
};
export const announcementSource = {
  url: 'https://www.thedailybeast.com/trumps-most-foul-mouthed-goon-makes-sensational-move',
  title: "Trump's Most Foul-Mouthed Goon Makes Sensational Move",
};

export function announcementReview() {
  const saved = review(announcement.content_text);
  const fact = saved.fact_check!;
  fact.sources = [announcementSource];
  fact.content_harm.findings = [];
  fact.summary = 'The cited excerpts repeat the announcements but do not show that any official classification or casualty record changed.';
  fact.claims = [
    {
      claim: 'In the post attributed to Donald Trump, he declares Nidal Hasan’s attack an act of terrorism.',
      verdict: 'supported', source_urls: [announcementSource.url],
      explanation: 'The supplied post makes the declaration, and the cited excerpt repeats its wording. The excerpt does not independently establish who posted it, when it was posted, or whether the declaration had any formal legal or administrative effect.',
    },
    {
      claim: 'In the post attributed to Donald Trump, he says the death toll from Nidal Hasan’s attack will be counted as 14.',
      verdict: 'supported', source_urls: [announcementSource.url],
      explanation: 'The cited excerpt repeats the announced figure of 14. The supplied post says whom it includes, but the excerpt does not independently confirm that detail, establish the previously reported count, or show that any official casualty record was updated.',
    },
  ];
  fact.evidence_quotes = fact.claims.map((claim, index) => ({claim_index: index, source_url: announcementSource.url, quote: claim.claim}));
  return saved;
}
