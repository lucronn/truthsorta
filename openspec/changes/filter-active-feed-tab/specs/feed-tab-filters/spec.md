# Feed tab filters

## Purpose

Readers can see and change their filter on the active Posts or Media tab.

## ADDED Requirements

### Requirement: Show filters on the selected feed tab

The selected tab SHALL display the current filter and open a menu offering With claims, All reviewed and High harm.

#### Scenario: Switch views

- **WHEN** a reader switches to the other tab
- **THEN** the new tab shows the current filter, the search persists and the menu stays closed.

#### Scenario: Select or dismiss

- **WHEN** the reader opens the menu by touch, pointer or keyboard
- **THEN** the current filter is checked, choosing an option updates the feed, and dismissing without a choice keeps the current view.

#### Scenario: Bookmark tabs

- **WHEN** a reader opens Bookmarks
- **THEN** the post type tabs and search operate independently of the feed filter.
