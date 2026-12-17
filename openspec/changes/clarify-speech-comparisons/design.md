# Design

## Context

Both attributed posture and older harm findings feed the same scripture comparison. Target metadata may describe several communities and can differ from the subject of a political attack.

## Goals

Use the passage to explain the conduct once, relate it to the teaching, and preserve the identified people, evidence and scoring.

## Decisions

Keep the attribution and target checks independent of the wording. For the repeated endorsement text, use the adjacent, explicit candidate name only when the passage matches unambiguously. Use the existing comparison version for cache reconciliation.

## Risks

Short or ambiguous excerpts could associate the wrong candidate. Fall back to the reviewed conduct if the surrounding text cannot establish the connection.
