@layout @panels
Feature: The context dock follows the session's panels
  F45, C6 5.2.0. A session's panels open the context dock with no gesture, a session without
  panels leaves the terminal alone, and a collapsed rail counts what is behind it.

  Scenario: A panel opens the dock by itself, and the collapsed rail counts it
    Given AugDeck is running
    And a session "alpha" is ready in "alpha"
    Then the "context dock" is closed
    When I ask "alpha" to show the progress "build" titled "Build" at 3 of 8
    Then the "context dock" is open
    And the "context dock" rail shows no count
    Given a session "beta" is ready in "beta"
    Then the "context dock" is closed
    And the "context dock" rail shows no count
    When I switch to "alpha"
    Then the "context dock" is open
    When I close the "context dock"
    Then the collapsed "context dock" counts 1
    And the collapsed context rail reads "3/8"
    When I ask "alpha" to show the progress "build" titled "Build" at 4 of 8
    Then the collapsed "context dock" counts 1
    And the collapsed context rail reads "4/8"
    When I ask "alpha" to show the task list "plan" titled "Release plan" with:
      | task        | status |
      | write notes | doing  |
    Then the context dock is open on the panel "plan"
