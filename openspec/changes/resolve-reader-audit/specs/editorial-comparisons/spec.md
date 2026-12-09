# Editorial comparisons

## Purpose

Rankings and statistics show their units, coverage and contributing evidence, while the API reference supports the same reader tasks.

## ADDED Requirements

### Requirement: Legible ranking and statistical comparisons
The system SHALL identify rank measures and tie rules, the qualifying commenter population, the reporting period and sample denominator. It SHALL let readers inspect actual contributing examples and distinguish word occurrences from distinct posts.

#### Scenario: Compare rankings on a phone
- **WHEN** a reader visits a filtered Hall tab or compares equal harm scores
- **THEN** the relevant metric, rank and short tie information are available, the rank fits on one line, and reloading restores the selected list

#### Scenario: Read a week in progress or a word count
- **WHEN** the observation window covers only part of a week or one term occurs repeatedly
- **THEN** coverage and sample sizes are visible and disclosable examples come from the same population as the metric

### Requirement: Responsive Hall rankings
The reader SHALL keep a recent completed ranking accessible while it calculates the next list from saved records.

#### Scenario: Read while rankings refresh
- **WHEN** several readers open the Hall during a refresh
- **THEN** they can read the last completed ranking, concurrent recalculations share one result, and the refresh control can retrieve the new list

### Requirement: Public documentation by reader task
The API SHALL share typed response definitions, operation groups and a working read-only quick start between its interactive explorer and reference.

#### Scenario: Inspect service health
- **WHEN** a developer opens the public documentation or calls the health endpoint
- **THEN** the sample and runtime response describe the same JSON object
