## Context

The feed, archive, and Hall share presentation components and saved editorial reviews. The previous five-level game measured predictions. The archive can change when a first review receives additional research.

## Goals / Non-Goals

Keep the editorial score and four direct rating buttons visible. Put the independent analysis inside review details. Retain historical predictions separately. Preserve published first readings.

## Decisions

- Store one changeable vote per anonymous browser and published item. Batch aggregate reads. Use the response from a successful write to update the card.
- Compare original wording, attributed media transcripts, existing judgments, and the source passages in the archive. Identify alternative readings and separate possible from supported findings.
- Use a durable leased queue for each publication. Cache critiques by original content, editorial evidence, and critic policy. Check the publication again before committing.
- Commit each report together with its validated guidance IDs. Only fixed checklist instructions can enter reviewer prompts. Readers can trace guidance to the finding that prompted it.

## Risks / Trade-offs

A browser identifier cannot establish unique people across devices or private browsing. An independent reading cannot verify unavailable source material. Keep those limits explicit. Run inference outside SQLite transactions and let leases recover interrupted work.

## Migration Plan

Create additive tables and publication triggers on origin startup. Schedule new publications automatically and allow older cards to request analysis on opening the section. Preserve existing predictions, scores, and active regrade jobs.
