@expand
Feature: A context panel opens over the window and comes back unchanged
  F38, C6. Expand, the leader key or the palette lays the dock's panel over the window under a bar
  with its title and Close; esc, Close or the leader key bring it back, and nothing in it is rebuilt.

  Scenario: A live panel keeps its frame and what the operator opened in it
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to show the live "details" panel "details" with state '{}'
    And I click "Details" in the panel "details"
    Then the panel "details" shows "Details open"
    When I remember the frame of "details"
    And I remember the terminal
    And I expand the panel "details"
    Then the panel "details" is expanded
    And the expanded panel "details" shows "Details open"
    When I press esc inside the panel "details"
    Then the panel "details" is back in the dock
    And the panel "details" shows "Details open"
    And the frame of "details" is the same one
    And the terminal is the same one

  Scenario: A typed panel expands with the leader key and closes with Close or esc
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    When I ask "alpha" to show the task list "plan" titled "Release plan" with:
      | task        | status |
      | write notes | doing  |
    And I expand the panel "plan" with the leader key
    Then the panel "plan" is expanded
    And the expanded panel "plan" shows "write notes"
    When I close the expanded panel with Close
    Then the panel "plan" is back in the dock
    When I expand the panel "plan"
    And I close the expanded panel with esc
    Then the panel "plan" is back in the dock
