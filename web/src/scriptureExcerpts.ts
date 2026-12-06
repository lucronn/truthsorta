import { scriptureChapters } from './scriptureText';

// Verbatim excerpts from the public-domain World English Bible Classic.
const passages: Record<string, [reference: string, chapter: string, verse: number, quote: string]> = {
  'Luke 6:27-28, 36-37': ['Luke 6:27', 'LUK06', 27, 'love your enemies, do good to those who hate you'],
  'Luke 10:33-37': ['Luke 10:37', 'LUK10', 37, 'Go and do likewise.'],
  'Luke 18:9-14': ['Luke 18:14', 'LUK18', 14, 'everyone who exalts himself will be humbled, but he who humbles himself will be exalted'],
  'Matthew 7:1-5': ['Matthew 7:5', 'MAT07', 5, 'First remove the beam out of your own eye'],
  'Matthew 25:35-40': ['Matthew 25:35', 'MAT25', 35, 'I was a stranger and you took me in.'],
  'Matthew 25:35': ['Matthew 25:35', 'MAT25', 35, 'I was a stranger and you took me in.'],
  'Matthew 5:22': ['Matthew 5:22', 'MAT05', 22, 'Whoever says, ‘You fool!’ will be in danger of the fire of Gehenna.'],
  'Ezekiel 18:20': ['Ezekiel 18:20', 'EZK18', 20, 'The son shall not bear the iniquity of the father, neither shall the father bear the iniquity of the son.'],
  'Deuteronomy 24:17': ['Deuteronomy 24:17', 'DEU24', 17, 'You shall not deprive the foreigner or the fatherless of justice'],
  'Exodus 23:1': ['Exodus 23:1', 'EXO23', 1, 'You shall not spread a false report.'],
  'Luke 3:11': ['Luke 3:11', 'LUK03', 11, 'He who has two coats, let him give to him who has none.'],
  'James 3:9-10': ['James 3:10', 'JAS03', 10, 'Out of the same mouth comes blessing and cursing.'],
  'Ephesians 4:25': ['Ephesians 4:25', 'EPH04', 25, 'putting away falsehood, speak truth each one with his neighbor'],
  'Ephesians 4:29': ['Ephesians 4:29', 'EPH04', 29, 'Let no corrupt speech proceed out of your mouth'],
  '1 Thessalonians 5:18': ['1 Thessalonians 5:18', '1TH05', 18, 'In everything give thanks'],
  'Philippians 2:4': ['Philippians 2:4', 'PHP02', 4, 'each of you also to the things of others'],
  'James 2:8-9': ['James 2:9', 'JAS02', 9, 'if you show partiality, you commit sin'],
  'John 7:24': ['John 7:24', 'JHN07', 24, 'Don’t judge according to appearance, but judge righteous judgment.'],
  '1 Corinthians 4:5': ['1 Corinthians 4:5', '1CO04', 5, 'judge nothing before the time, until the Lord comes'],
  'Romans 12:15': ['Romans 12:15', 'ROM12', 15, 'Weep with those who weep.'],
  'Romans 12:17': ['Romans 12:17', 'ROM12', 17, 'Repay no one evil for evil.'],
};

export function scriptureExcerpt(reference: string) {
  const normalized = normalizeReference(reference);
  const key = normalized === 'Luke 6:27-28' ? 'Luke 6:27-28, 36-37' : normalized;
  if (!Object.hasOwn(passages, key)) {
    const passage = scripturePassage(reference);
    const first = passage?.verses[0];
    return first && passage ? {
      label: `${passage.chapter}:${first.number}`, quote: first.text, url: passage.url,
    } : undefined;
  }
  const [label, chapter, verse, quote] = passages[key];
  return {label, quote, url: `https://ebible.org/eng-web/${chapter}.htm#V${verse}`};
}

function normalizeReference(reference: string) {
  return reference.trim().replace(/\s+/g, ' ').replace(/\s*[–—-]\s*/g, '-').replace(/,\s*/g, ', ');
}

export function scripturePassage(reference: string) {
  const match = /^([^:]+):(\d+(?:-\d+)?(?:, \d+(?:-\d+)?)*$)/.exec(normalizeReference(reference));
  if (!match) return undefined;
  const [, chapter, ranges] = match;
  if (!Object.hasOwn(scriptureChapters, chapter)) return undefined;
  const source = scriptureChapters[chapter];
  const verses: {number: number; text: string}[] = [];
  for (const range of ranges.split(', ')) {
    const [start, end = start] = range.split('-').map(Number);
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) return undefined;
    for (let number = start; number <= end; number++) {
      if (!source.verses[number]) return undefined;
      verses.push({number, text: source.verses[number]});
    }
  }
  return {chapter, verses, url: `https://ebible.org/eng-web/${source.file}.htm#V${verses[0].number}`};
}
