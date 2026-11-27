# Spec Delta

## Purpose

Select the intended analysis provider and model predictably while keeping credentials private and provider failures understandable to API clients.

## ADDED Requirements

### Requirement: OpenAI Terra is the default analysis provider
The service SHALL default to OpenAI `gpt-6.1-terra` for harm scoring and thread analysis, using the configured server-side OpenAI key. An explicit supported provider or model override SHALL take precedence. An unavailable selected provider MUST NOT cause an implicit switch to another provider.

#### Scenario: Both OpenAI and Gemini keys exist
- **WHEN** both keys are configured without an explicit provider override
- **THEN** analysis uses OpenAI `gpt-6.1-terra` and does not use the Gemini key

#### Scenario: Selected OpenAI key is missing
- **WHEN** OpenAI is selected but no OpenAI key is configured
- **THEN** health reports the selected agent as unconfigured, uncached harm scoring uses labeled heuristic fallback, and uncached analysis requiring a model returns a safe `503` error

#### Scenario: Explicit legacy provider selection
- **WHEN** an operator explicitly selects a supported alternative provider with its own valid configuration
- **THEN** requests use that provider and separate its results from OpenAI cache entries

### Requirement: Configuration is loaded consistently
The service SHALL load project environment defaults before resolving provider, transport, timeout, and cache settings. Process environment overrides SHALL take precedence. Invalid settings SHALL produce a clear diagnostic without exposing secret values.

#### Scenario: Model and provider are configured in the local environment file
- **WHEN** the application starts with those settings only in its local environment file
- **THEN** the first analysis request uses those settings consistently

#### Scenario: Process override
- **WHEN** the process environment supplies a model different from the local environment file
- **THEN** the process environment model is selected

### Requirement: Model requests use compatible controls
Requests to the selected Terra model SHALL use supported text/image and structured-output controls with bounded output, HTTP/1.1, and reasoning disabled by default for the existing fast triage workload. Provider errors MUST NOT trigger repeated billable calls merely to try a different response format.

#### Scenario: Terra text scoring
- **WHEN** uncached text is scored with the default configuration
- **THEN** one compatible structured request is sent to OpenAI with the configured output limit and reasoning setting

#### Scenario: Provider rejects the request
- **WHEN** OpenAI returns an authentication, quota, or server error
- **THEN** the service returns its documented failure or fallback without resubmitting the same request in another output format

### Requirement: Public provider diagnostics are secret-safe
Provider status SHALL expose only allowlisted facts such as selected provider, model, and configuration presence. Public responses and routine logs MUST NOT contain keys, authorization headers, raw provider error bodies, or credential-bearing URLs.

#### Scenario: Provider error echoes a synthetic credential
- **WHEN** a provider failure includes a credential in its message or response body
- **THEN** the public error and routine logs contain a stable failure code and omit that credential and the raw body

#### Scenario: Health check
- **WHEN** a client requests health
- **THEN** it can identify the selected provider and model without causing a provider call or receiving credential values
