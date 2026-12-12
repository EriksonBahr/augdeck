@panels-app @mcp
Feature: Live panels change on screen without being rebuilt
  F31, F32, C3. An app panel is a view and a state; the agent patches the state, the operator's
  clicks can come back to the agent, and a broken view says so instead of going blank.

  @smoke
  Scenario: A state patch updates the panel in the same frame
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to show the live "counter" panel "counter" with state '{"count": 1}'
    Then "alpha" shows the panel "counter"
    And the panel "counter" shows "Count: 1"
    And the panel "counter" has no view error
    When I remember the frame of "counter"
    And I ask "alpha" to set "count" to 5 in the panel "counter"
    Then the panel "counter" shows "Count: 5"
    And the frame of "counter" is the same one

  Scenario: A click reported back reaches the agent, which answers in the panel
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to show the live "counter" panel "counter" with state '{"count": 5}', reporting clicks back
    And I tell "alpha" to add 1 to "count" whenever "counter" reports "bump"
    And I click "Bump" in the panel "counter"
    Then AugDeck hears the action "bump" from "alpha"
    And the click reached "alpha" and it took a turn
    And the panel "counter" shows "Count: 6"

  Scenario: A click on a panel that does not report back costs no turn
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to show the live "counter" panel "counter" with state '{"count": 1}'
    And I click "Bump" in the panel "counter"
    Then AugDeck hears the action "bump" from "alpha"
    And "alpha" took no turn since the click
    And the panel "counter" shows "Count: 1"

  Scenario: A view that throws shows the error and a way to reload, and a fixed view recovers
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to show the live "hook misuse" panel "broken" with state '{}'
    Then the panel "broken" shows a view error with a way to reload
    When I remember the frame of "broken"
    And I reload the view of "broken"
    Then the frame of "broken" was rebuilt
    And the panel "broken" shows a view error with a way to reload
    When I ask "alpha" to show the live "counter" panel "broken" with state '{"count": 2}'
    Then the panel "broken" shows "Count: 2"
    And the panel "broken" has no view error

  Scenario: A view that sizes itself survives the dock being resized
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to show the live "self-sizing banner" panel "banner" with state '{"label": "ready"}'
    Then the panel "banner" shows "Banner ready"
    When I remember the frame of "banner"
    And I make the context dock narrower
    Then the panel "banner" has no view error
    And the panel "banner" shows "Banner ready"
    When I make the context dock wider
    Then the panel "banner" has no view error
    And the frame of "banner" is the same one
