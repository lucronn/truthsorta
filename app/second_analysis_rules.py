"""The only reusable instructions a second reading can contribute to future reviews."""
from typing import Literal


LessonId = Literal[
    "speaker_attribution", "claim_coverage", "source_scope", "rhetorical_target",
    "threat_context", "coded_language", "counterevidence",
]

LESSON_CATALOG: dict[LessonId, str] = {
    "speaker_attribution": "Identify who said the quoted words and check the surrounding text for endorsement, reporting, or rejection.",
    "claim_coverage": "Compare each consequential assertion and qualification in the item with the claims the review addresses.",
    "source_scope": "Compare the claim and its cited passage on the event, dates, population, measure, and strength of the conclusion.",
    "rhetorical_target": "Name the target and show which words support the proposed rhetorical reading in context.",
    "threat_context": "Identify the speaker, target, proposed action, and conditions before characterizing a statement as a threat.",
    "coded_language": "Check a proposed coded meaning against documented usage in context and a plausible ordinary reading.",
    "counterevidence": "Compare the review's interpretation with the strongest competing reading supported by the item or its cited evidence.",
}
