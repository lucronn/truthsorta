import type { CommenterPattern } from './types';

export const commenterBadges = {
  claim_driven: {
    name: 'Vanus', translation: 'fruitless', color: 'amber',
    glossary: 'Cited disputes or mixed findings drive the score in at least half of the qualifying replies.',
    evidence: 'Claim-driven replies',
  },
  lower_harm_replies: {
    name: 'Inanis', translation: 'empty', color: 'green',
    glossary: 'At least three replies score below 25 without factuality points and make up most of the qualifying replies.',
    evidence: 'Lower-harm replies',
  },
  targeted_abuse: {
    name: 'Maculatus', translation: 'stained', color: 'red',
    glossary: 'The review identifies abuse directed at a specific person or group.',
    evidence: 'Replies with identified targeted abuse',
  },
  recurring_harm: {
    name: 'Recurrens', translation: 'recurring', color: 'red',
    glossary: 'Replies score 25 or higher in at least three distinct reviewed threads.',
    evidence: 'Reviewed threads with moderate or higher harm',
  },
} satisfies Record<CommenterPattern['kind'], {
  name: string;
  translation: string;
  color: 'green' | 'amber' | 'red';
  glossary: string;
  evidence: string;
}>;
