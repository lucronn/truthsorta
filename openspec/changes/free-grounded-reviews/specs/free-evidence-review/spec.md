# Spec Delta

## Purpose
Provide source-backed contextual reviews using free inference and independent retrieval, with explicit evidence and quota limitations.

## ADDED Requirements

### Requirement: Verifiable claims use retrieved evidence
The service SHALL plan claims across the complete item, retrieve relevant evidence, and synthesize an individual review. Factual verdicts MUST cite retrieved page text or attributed human fact-check records and include matching evidence quotations. Search snippets alone SHALL NOT establish a factual verdict.

#### Scenario: Invented quotation or citation
- **WHEN** a model cites an unseen URL or quotes text absent from its supplied evidence
- **THEN** the result is rejected and is not committed as a successful review

#### Scenario: Source passage selection
- **WHEN** the model selects a supplied passage ID for a claim
- **THEN** the server copies the original passage and URL into the result, and an unseen ID is rejected

#### Scenario: Recent claim without adequate coverage
- **WHEN** available evidence cannot establish a claim or search fails
- **THEN** the review identifies insufficient evidence or returns an explicit unavailable state rather than inventing certainty

#### Scenario: Context is not direct factual evidence
- **WHEN** a cited passage only documents a symbol or trope's meaning and does not establish a separate factual assertion
- **THEN** that assertion remains unverified without a factuality penalty, while independently evidenced harmful targeting may still contribute content harm

### Requirement: No implicit paid inference
The free review configuration SHALL use an explicit model and credential independently from legacy scoring. Quota exhaustion and provider failure SHALL NOT cause a paid fallback. Requests SHALL share persistent request limits and cooldowns across processes.

#### Scenario: Free quota is exhausted
- **WHEN** a provider rejects a request for exhausted quota or the configured daily allowance is spent
- **THEN** new work pauses with a retryable status while completed reviews remain readable without provider calls

### Requirement: Conservative prefilter and vision
Exact routine acknowledgments and slogans without media SHALL receive a cached no-verifiable-claim result without model or search work. Substantive insults, ambiguous coded speech and media SHALL remain reviewable. Supported images SHALL participate in planning and assessment.

#### Scenario: Insult includes a factual allegation
- **WHEN** a message combines an insult with an allegation
- **THEN** it is not excluded as a simple opinion and its factual allegation is reviewed

#### Scenario: Routine reply with an image
- **WHEN** a routine phrase accompanies an image
- **THEN** the image participates in review rather than being bypassed by the text prefilter

### Requirement: Retrieval has bounded public access
Retrieval SHALL reject credentials, local/private addresses, unsafe schemes, redirects to private networks, oversized responses and unsupported content. Search and page work SHALL be bounded by the request budget. Retrieved text SHALL be treated as untrusted evidence.

#### Scenario: Search result targets local infrastructure
- **WHEN** a search result or redirect resolves to a private address
- **THEN** it is excluded without sending a request to that address
