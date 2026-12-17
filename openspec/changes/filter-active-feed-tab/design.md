# Design

## Context

Posts and Media act as tabs in both Home and Bookmarks. The existing feed view carries the shared filter, query and media selection.

## Goals

Keep discovery and switching in a single row. Preserve touch targets, keyboard navigation and saved feed links.

## Decisions

Use the active feed tab as the menu trigger. Pair its tab label with the current filter and a chevron. Render a radio menu adjacent to the tab list. Selecting an inactive tab switches content in one action.

## Risks

Menu focus can conflict with tab navigation. Use up and down inside the menu and retain horizontal navigation between tabs. Dismiss on outside interaction and restore focus on selection or Escape.
