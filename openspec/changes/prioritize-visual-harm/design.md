## Context

The first-100 selection already retains image-only replies. Both durable workers currently choose post jobs first. The two workers can prefer different kinds of eligible work while retaining shared leases, backoff, caching, and provider quotas.

## Goals / Non-Goals

**Goals:** Prioritize eligible image replies, distinguish their observable content from factual verification, and expose the highest completed scores and the evidence the reviewer saw.

**Non-Goals:** Change the covered accounts, infer harm from the presence of an attachment alone, or refresh previously completed scores in bulk.

## Decisions

- Use the presence of validated image URLs and an observed comment item type to select eligible visual work. Let the other worker keep the existing order and fall back to that order when no image reply is eligible.
- Send image-specific guidance only when the payload includes an image. This preserves existing text plan keys and completed results. Describe visible elements and their relationship to the target. Maintain the evidence threshold for context-dependent labels and fact checks.
- Sort completed visible replies by combined harm within the captured sample. Use the identified image excerpt in ranked cards when there is no text, with original media under its existing disclosure.

## Risks / Trade-offs

Queue priority determines when a job can run. Vision provider limits can still delay a review. The harm grade and identified finding control which replies appear.
