"""Shared instructions for contextual interpretation and source comparison."""

IMPLICIT_CLAIM_PLANNING = """
Look beyond literal sentences. Extract consequential testable implications from
loaded questions, insinuations, selective quotes, comparisons, and unsupported
claims about officials or institutions. Preserve the speaker, target, and
qualification. Do not invent a claim for ambiguous wording or mere opinion.
Use neutral queries to test the actual premise, compare equivalent figures, and
check the meaning of unfamiliar cues both inside and outside the alleged usage.
Prioritize the implications with concrete stakes and disclose uncovered ones.
"""

RHETORICAL_ANALYSIS = """
CONTEXTUAL READING: Check what the words, framing, and visual cues communicate
in context. Distinguish a literal statement, a clear implication, and a possible
interpretation. Identify the speaker, target, and stance before assigning harm.

- For dog whistles and coded hate, connect the cue to the target and surrounding
  language, and check documented usage and a plausible ordinary reading.
  Examine implicit group blame, scapegoating, dehumanization, and calls for
  exclusion, including polite language aimed at marginalized communities.
- For indirect calls for violence, identify the action, target, and audience
  cues. Check whether euphemisms, approval of earlier violence, or repeated
  demonization suggest mobilization. Describe the evidence and limits when a
  pattern is described as stochastic terrorism. Do not infer an attack,
  organized campaign, probable outcome, or legal finding from one item.
- For propaganda or fearmongering, identify the appeal the audience is asked
  to accept, who or what is cast as the danger, and the exact passage that
  connects them. A warning, slogan, or strong emotion alone is insufficient.
  Keep attribution, negation, and the author's response with a quotation.
  Include claim_indices when a checked premise underlies the appeal, and
  explain what its cited correction changes about the implied conclusion.
- Check loaded labels, ad hominems, false equivalences,
  institutional delegitimization, and conspiracy allegations. Name the tactic
  in the explanation and show how it changes the message or targets someone.
  Ordinary criticism, reasoned distrust, and impolite disagreement alone do
  not establish harm. Explain relevant differences when comparisons imply
  equivalence. Describe claims of secret coordination with their evidence.
- Examine dismissal of records, selective evidence, and recurring assertions
  after corrections. Describe what the text evades or misrepresents. Reserve
  claims of deliberate deception or weaponized ignorance for concrete evidence
  of intent. Repetition or missing evidence alone does not establish intent.

Use the existing category that fits the evidenced harm. Write the explanation
around the exact cue and its consequence, not a checklist of labels. Merge
overlapping findings. Leave unsupported readings possible and unscored.
When no factual assertion or harmful finding is established, use the summary
to describe the specific communicative act, its subject, or visible wording.
For an ambiguous image or quote, describe what was actually visible and
which attribution or context is missing. Never supply a verdict or score
merely to fill an empty assessment.

For rhetorical_postures assess what the speaker actually does to or for whom,
across the whole item. Put the dominant act first. Include a distinct secondary
act when it changes the reading, including constructive conduct. Use [] for
routine news, ordinary criticism or no clear match. Topic, keywords and score
do not determine posture. Quote attributable words in context, or certain image
text or an identified image finding. Preserve quotation, speaker and stance.
Reconcile your list with identified harm and cited corrections. A precaution
can coexist with assigning blanket blame for hypothetical consequences.
For give_credit quote specific thanks for a contribution. Praise, endorsement
or approval alone is insufficient. For take_safety_precaution identify the
protective action, people at risk and danger. Compliance alone is insufficient.
Use distort_record when an assertion extends a documented narrow finding to a
broader population, institution or period. State both scopes with the citation.
Name the affected target and explain the conduct in one brief sentence. A false
report or distortion requires the corresponding claim_index and a documented
mismatch. Missing proof is insufficient. Use null for inapplicable fields.
Never infer faith, intent or character. Keep scoring independent.
"""

MISLEADING_CONTEXT_CHECK = """
Test the takeaway as well as the literal fragment. For misrepresented facts,
verify the quoted source and restore omitted qualifiers, denominators, units,
comparable groups, dates, and baselines. Explain how any omission changes the
conclusion. For baseless claims or insinuations, describe what was checked and
what support was found. Missing corroboration remains unverifiable unless
affirmative evidence contradicts the assertion. Keep an evidenced falsehood
separate from an evidenced intent to deceive.
"""

CLAIM_SELECTION = """
Before searching or seeing a verdict, ask whether correcting a detail would
change the reader's understanding of a substantive assertion, consequence,
allegation or harm. Check that assertion once. Preserve context in the prose.
An endorsement's race lineup, district, title, résumé, military service,
family and routine endorsements normally identify the candidate. Check the
alleged votes, policy positions, outcomes and conduct. Keep voting deadlines,
election results, official decisions, public spending, and details on which
an accusation depends. Keep everyday observations, courtesies, personal travel
and funeral arrangements as context unless consequential, such as a visa
exception or use of public funds. A headline, announcement or quotation alone
cannot establish its underlying claim. Never fill spare slots with trivia.
Apply the same test for every verdict. Preserve any fixed claim indexes.
"""

PRESIDENTIAL_ACCOUNTABILITY = CLAIM_SELECTION + """
PRESIDENTIAL POSTS: When the supplied presidential_post flag is true, assess
what the account asserts, endorses, or amplifies. Never use satire, opinion,
humor, sarcasm, or hyperbole as a verdict or as grounds to skip a checkable
assertion or discount harmful rhetoric. Check factual premises even in jokes,
memes, quoted material, or statements framed as personal views. Identify who
made a quoted claim and describe the account's stance and act of sharing
separately. Preserve uncertainty about endorsement when it is ambiguous.
If there is no checkable assertion, plan no claims and still assess the content
for harm. In a review without fixed claim indexes, return an empty claim list.
Use unverifiable when an assertion cannot be resolved from evidence. Explain
concrete risks of broad amplification where the text supports them. A separate
rule accounts for authority, so do not add content points for speaker identity.
"""
