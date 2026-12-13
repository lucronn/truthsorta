# Reader evidence

## Purpose

Readers can see what a completed review established, what specific wording supports that reading, and how to inspect the underlying evidence.

## Requirements

### Requirement: Compact reading across surfaces
The reader SHALL present the original item, essential result and available evidence on the feed, bookmarks, Hall tabs, archive and detail surfaces. It SHALL keep extended explanations behind accessible disclosures and group recurring material on the recap and methodology pages.

#### Scenario: Open a review on a phone or desktop
- **WHEN** a reader inspects a completed post or comment
- **THEN** the original, score or assessment limit, sources, sharing, and keyboard- and touch-accessible details remain available without repeated introductory copy.

#### Scenario: Follow a passage into the same report
- **WHEN** a reader opens a score, a fact verdict, a card review, or a highlighted passage of a post or reply
- **THEN** one Review & sources dialog opens for that item. A passage initially shows only its original words or attributed image description, applicable findings, and cited sources. The reader can switch to the whole review in the same dialog.
- **AND** the passage URL can reopen the saved evidence. Navigating within the report never stacks another dialog. Closing it restores the originating control when it is still on the page.

#### Scenario: Scan a card with completed but unresolved claims
- **WHEN** a saved review contains both supported claims and claims the public evidence did not settle
- **THEN** the card shows the saved outcomes without implying a review job is still running.

### Requirement: A reading grounded in the saved record
The reader SHALL surface an attributable finding, a checked claim, a contextual observation, or a specific evidentiary limitation. It SHALL distinguish assessed zero harm from missing visual or factual evidence.

#### Scenario: Useful content without a contradiction
- **WHEN** a saved item contains substantive rhetoric or a contextual summary and has no supported factual correction
- **THEN** the reader identifies what the item says or how it frames its subject, preserves the status of possible findings and unresolved claims, and uses the existing saved evidence.

### Requirement: Contextual Christian comparison
The comparison SHALL select scripture by the conduct supported in the particular item, including fear appeals, propaganda and misrepresented facts where warranted. It SHALL preserve the speaker, distinguish disagreement from sourced contradiction and present the relevant scripture and specific application.

#### Scenario: Comparing two different rhetorical tactics
- **WHEN** one saved item supports an appeal to fear and another presents a misleading selection of established facts
- **THEN** their assessments identify the respective behavior and apply appropriate passages with a traceable excerpt, without forcing a moral judgment on routine or ambiguous material.
