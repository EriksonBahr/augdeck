@panels-html @mcp
Feature: Html panels run caged
  F10, F17, C3, SECURITY.md. An html panel is the agent's own markup in a sandboxed frame with no
  origin, no network and no eval; its only way out is reporting an action.

  @smoke
  Scenario: The frame is sandboxed and the page inside finds every door shut
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to show the cage probe "cage"
    Then "alpha" shows the panel "Cage probe"
    And the html panel "cage" runs in the sandbox
    And the html panel "cage" reports "top:blocked"
    And the html panel "cage" reports "eval:blocked"
    And the html panel "cage" reports "cookie:blocked"
    And the html panel "cage" reports "net:blocked"

  Scenario: A click inside the cage reaches AugDeck as a panel action
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to show the cage probe "cage"
    And I click "Ping" in the html panel "cage"
    Then AugDeck hears the action "ping" from "alpha"
    And "alpha" took no turn since the click
