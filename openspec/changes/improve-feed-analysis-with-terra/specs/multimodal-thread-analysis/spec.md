# Spec Delta

## Purpose

Analyze social posts together with their images and comments while making the supplied context, omissions, and factuality limits visible to clients.

## ADDED Requirements

### Requirement: Analyze accepts bounded image inputs
`POST /analyze` SHALL accept an optional `image_urls` list containing at most four HTTPS image URLs or base64 PNG, JPEG, or WebP data URLs. Existing text-only requests SHALL remain valid. The combined decoded inline image size MUST NOT exceed 2 MiB, and an HTTPS URL MUST NOT exceed 2,048 characters.

#### Scenario: Text and image analysis
- **WHEN** a request includes valid text and two image inputs
- **THEN** both images and the text are supplied to the selected vision model and the response reports two images included

#### Scenario: Image-only post
- **WHEN** `post_text` is an empty string and a valid image input is supplied
- **THEN** the request is accepted and the analysis can describe visible content

#### Scenario: Invalid image input
- **WHEN** an image list exceeds four items or contains malformed base64, an unsupported media type, a URL with embedded user credentials, a non-HTTPS remote URL, or an over-limit value
- **THEN** the service returns `422` before any provider request

### Requirement: Briefs include supported post attachments
`GET /posts/{id}/brief` SHALL include up to four supported image attachments by default, deduplicated in source order. Clients SHALL be able to disable images with `include_images=false`. Video and audio MUST NOT be presented as analyzed media.

#### Scenario: Post has mixed attachments
- **WHEN** a post contains duplicate images, five distinct images, and a video
- **THEN** at most four distinct images are included and metadata reports the omitted attachments

#### Scenario: Images are disabled
- **WHEN** a client requests a brief with `include_images=false`
- **THEN** no image input is sent to the provider and the response reports that images were excluded

### Requirement: Image processing preserves credential separation
The API SHALL pass validated image inputs to the selected provider without fetching arbitrary image URLs from the relay. It MUST NOT attach Truth session credentials, client authorization, or cookies to image requests. Literal private/loopback addresses and localhost-style remote URLs SHALL be rejected.

#### Scenario: User supplies a local network image URL
- **WHEN** an image URL targets a loopback, private literal address, or localhost hostname
- **THEN** validation rejects it before any provider or local image fetch

#### Scenario: Public post image
- **WHEN** a supported public post image is included
- **THEN** its model input contains the image reference and no Truth authentication headers or cookies

### Requirement: Analysis reports actual coverage
Brief and analyze responses SHALL retain existing fields and add input coverage metadata, including comments available/included, images included/omitted, text truncation, and any comment-fetch failure or pagination limit. Context absent because of an error MUST NOT be described as a complete empty thread.

#### Scenario: Comment retrieval fails
- **WHEN** a post is available but comments cannot be fetched
- **THEN** a successful post/image analysis reports incomplete comment coverage and a safe failure code

#### Scenario: Comments are disabled
- **WHEN** a brief is requested with `max_comments=0`
- **THEN** it performs no comment fetch and reports zero comments included by request

#### Scenario: Provider cannot process an image
- **WHEN** the provider rejects or cannot retrieve a supplied image
- **THEN** analysis returns a safe provider error and does not cache or return a complete successful image analysis

### Requirement: Factuality remains explicitly model triage
Responses SHALL identify factuality as model-based triage without external verification. Prompts SHALL distinguish visible evidence from claims about authenticity, identities, dates, and external events. Unverifiable assertions MUST NOT be converted into verified facts merely because they appear in an image.

#### Scenario: Screenshot contains an unsupported factual claim
- **WHEN** an image contains a factual assertion without independent supporting evidence
- **THEN** analysis distinguishes the visible assertion from verification and identifies its model-only evidence basis

#### Scenario: Unsupported source attribution
- **WHEN** the model returns an analysis without any external retrieval having occurred
- **THEN** the response does not claim that external sources were checked
